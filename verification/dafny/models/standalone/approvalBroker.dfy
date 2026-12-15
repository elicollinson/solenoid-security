// MODEL of one approval's lifecycle in ApprovalBroker: src/approvals.ts.
//
// Hand-transcribed, not generated: the broker is async, and LemmaScript
// cannot take it. Each broker operation on an approval runs under that
// approval's lock (withApprovalLock), and ApprovalStore.settle is atomic and
// refuses a record that is not open, so each operation below is one atomic
// step. What runs the tool: the broker itself, in recheckAndAuthorize (after
// the lock, on the record it has just settled approved), or a blocking
// ask's caller, once released as approved.

datatype Status = Open | Approved | Declined | Expired
datatype Mode = Blocking | Deferred
datatype Perm = Allow | Ask | Deny
// A blocking ask's caller: waiting on the approval, released with an
// outcome, or done (it ran the tool, or will not).
datatype Waiter = NoWaiter | Waiting | Released(outcome: Status) | Finished

datatype A = A(
  mode: Mode,
  status: Status,
  waiter: Waiter,
  brokerRuns: nat,
  callerRuns: nat,
  // The checks the broker's run passed (ghost record of why it ran).
  ranAfterChecks: bool
)

function Create(mode: Mode): A
{
  A(mode, Open, if mode == Blocking then Waiting else NoWaiter, 0, 0, false)
}

datatype Op =
  | AnswerChoice(approves: bool)
  // recheckAndAuthorize: the choice, the live permission, whether the stored
  // arguments still match their digest, the tool is still there, and its
  // arguments still validate.
  | Recheck(approves: bool, live: Perm, digestOk: bool, toolOk: bool, argsOk: bool)
  | SystemExpires              // a blocking ask's timeout or abort
  | CallerProceeds             // a released caller acts on its verdict

// Whether the operation goes through; otherwise it throws and changes nothing.
predicate Accepts(a: A, op: Op, guardMode: bool)
{
  match op
  case AnswerChoice(_) => a.status == Open
  case Recheck(_, _, _, _, _) => a.status == Open && (guardMode ==> a.mode == Deferred)
  case SystemExpires => a.status == Open && a.waiter == Waiting
  case CallerProceeds => a.waiter.Released?
}

function Release(w: Waiter, outcome: Status): Waiter
{
  if w == Waiting then Released(outcome) else w
}

// guardMode: recheckAndAuthorize refuses a blocking approval (the fix);
// false is the code before it.
function Step(a: A, op: Op, guardMode: bool): A
{
  if !Accepts(a, op, guardMode) then a
  else match op
    case AnswerChoice(approves) =>
      var s := if approves then Approved else Declined;
      a.(status := s, waiter := Release(a.waiter, s))
    case Recheck(approves, live, digestOk, toolOk, argsOk) =>
      if approves && live != Deny && digestOk && toolOk && argsOk then
        // Settled approved, the waiter (if any) released, then the tool run once.
        a.(status := Approved, waiter := Release(a.waiter, Approved),
           brokerRuns := a.brokerRuns + 1, ranAfterChecks := true)
      else
        a.(status := Declined, waiter := Release(a.waiter, Declined))
    case SystemExpires =>
      a.(status := Expired, waiter := Release(a.waiter, Expired))
    case CallerProceeds =>
      a.(callerRuns := a.callerRuns + (if a.waiter.outcome == Approved then 1 else 0), waiter := Finished)
}

function Run(a: A, ops: seq<Op>, guardMode: bool): A
  decreases |ops|
{
  if |ops| == 0 then a else Run(Step(a, ops[0], guardMode), ops[1..], guardMode)
}

predicate Inv(a: A)
{
  // The tool runs at most once, all told...
  a.brokerRuns + a.callerRuns <= 1
  // ...and only once approved.
  && (a.brokerRuns + a.callerRuns > 0 ==> a.status == Approved)
  // The broker runs it only for a deferred approval, after every check passed.
  && (a.brokerRuns > 0 ==> a.mode == Deferred && a.ranAfterChecks)
  // A caller waits only on a blocking approval, and is released with the outcome.
  && (a.mode == Deferred ==> a.waiter == NoWaiter && a.callerRuns == 0)
  && (a.mode == Blocking ==> a.waiter != NoWaiter)
  && (a.waiter == Waiting ==> a.status == Open)
  && (a.waiter.Released? ==> a.waiter.outcome == a.status && a.status != Open && a.callerRuns == 0)
  && (a.status == Open ==> a.brokerRuns == 0 && a.callerRuns == 0 && a.waiter != Finished)
}

lemma CreateInv(mode: Mode)
  ensures Inv(Create(mode))
{}

lemma StepInv(a: A, op: Op)
  requires Inv(a)
  ensures Inv(Step(a, op, true))
{
  if Accepts(a, op, true) {
    match op
    case AnswerChoice(_) =>
    case Recheck(_, _, _, _, _) =>
    case SystemExpires =>
    case CallerProceeds =>
  }
}

lemma RunInv(a: A, ops: seq<Op>)
  requires Inv(a)
  ensures Inv(Run(a, ops, true))
  decreases |ops|
{
  if |ops| > 0 { StepInv(a, ops[0]); RunInv(Step(a, ops[0], true), ops[1..]); }
}

// Settled once: an approval that has left `open` keeps its outcome.
lemma SettledIsFinal(a: A, op: Op, guardMode: bool)
  requires a.status != Open
  ensures Step(a, op, guardMode).status == a.status
{}

// Whatever happens to an approval, from its creation on, the tool runs at
// most once, and only once approved.
lemma AtMostOnce(mode: Mode, ops: seq<Op>)
  ensures var a := Run(Create(mode), ops, true);
    a.brokerRuns + a.callerRuns <= 1 && (a.brokerRuns + a.callerRuns > 0 ==> a.status == Approved)
{
  CreateInv(mode);
  RunInv(Create(mode), ops);
}

// A declining answer, or a refusal at recheck, means the tool never runs.
lemma DeclinedNeverRuns(mode: Mode, ops: seq<Op>)
  ensures Run(Create(mode), ops, true).status == Declined ==>
    Run(Create(mode), ops, true).brokerRuns + Run(Create(mode), ops, true).callerRuns == 0
{
  AtMostOnce(mode, ops);
}

// Before the fix: a blocking approval answered through recheckAndAuthorize
// ran the tool there, and released its caller approved, which ran it again.
lemma BeforeTheFixABlockingApprovalRanTwice()
  ensures var a := Run(Create(Blocking), [Recheck(true, Allow, true, true, true), CallerProceeds], false);
    a.brokerRuns + a.callerRuns == 2
{
  var a0 := Create(Blocking);
  var a1 := Step(a0, Recheck(true, Allow, true, true, true), false);
  assert a1.brokerRuns == 1 && a1.waiter == Released(Approved);
  var a2 := Step(a1, CallerProceeds, false);
  assert a2.callerRuns == 1;
  assert [Recheck(true, Allow, true, true, true), CallerProceeds][1..] == [CallerProceeds];
}
