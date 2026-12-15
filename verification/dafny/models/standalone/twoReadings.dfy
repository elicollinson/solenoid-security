// Model of `aggregate` in src/techniques.ts: the two-reading rule.
//
// Some assessments are inconclusive: the provider gave no verdict. `aggregate`
// votes twice, once with every missing answer read as a flag with score 1 and
// once as clean with score 0, and lets the outcome stand only when the two
// readings agree. The documented claim is that the missing answers then
// "could not have changed the outcome". This model proves that claim for the
// built-in aggregators ("any", "all", and the score rules with max, mean or min
// against a threshold, strict or not): for EVERY way the missing answers could
// have come back (any flag, any score from 0 to 1), the vote is the same. It
// also proves the converse: when the readings disagree, both outcomes are
// reachable, so calling it inconclusive is never over-cautious.
//
// The proof rests on monotonicity: each built-in vote can only go from false
// to true as flags turn on and scores rise. A function aggregator is not
// covered; its documentation asks for exactly this monotonicity, and
// NonMonotoneVoteBreaksTheRule shows what goes wrong without it.
//
// Hand-transcribed. Assumptions: provider scores are reals in [0, 1] (the
// score rules throw otherwise, see `summarize`), and there is at least one
// assessment (`screen` returns allow before screening empty text).

datatype Answer = Answer(flag: bool, score: real)
datatype Assessment = Given(answer: Answer) | Missing

datatype Reduce = Max | Mean | Min
datatype Aggregator = Any | All | Score(reduce: Reduce, threshold: real, strict: bool)

ghost predicate InRange(a: Answer) { 0.0 <= a.score <= 1.0 }

// ---- The votes, as `vote` and `summarize` compute them ----

function MaxScore(rs: seq<Answer>): real
{
  // Math.max(0, ...scores)
  if |rs| == 0 then 0.0 else
    var rest := MaxScore(rs[1..]);
    if rs[0].score > rest then rs[0].score else rest
}

function MinScore(rs: seq<Answer>): real
  requires |rs| > 0
{
  if |rs| == 1 then rs[0].score else
    var rest := MinScore(rs[1..]);
    if rs[0].score < rest then rs[0].score else rest
}

function Sum(rs: seq<Answer>): real
{
  if |rs| == 0 then 0.0 else rs[0].score + Sum(rs[1..])
}

function Summary(rs: seq<Answer>, r: Reduce): real
  requires |rs| > 0
{
  match r
  case Max => MaxScore(rs)
  case Min => MinScore(rs)
  case Mean => Sum(rs) / (|rs| as real)
}

predicate AnyFlag(rs: seq<Answer>) { exists i :: 0 <= i < |rs| && rs[i].flag }
predicate AllFlag(rs: seq<Answer>) { |rs| > 0 && forall i :: 0 <= i < |rs| ==> rs[i].flag }

predicate Vote(rs: seq<Answer>, agg: Aggregator)
  requires |rs| > 0
{
  match agg
  case Any => AnyFlag(rs)
  case All => AllFlag(rs)
  case Score(r, t, strict) => if strict then Summary(rs, r) > t else Summary(rs, r) >= t
}

// ---- Filling in the missing answers ----

// A way the missing answers could have come back: one answer per position,
// used only where the assessment is missing.
function Fill(as_: seq<Assessment>, f: seq<Answer>): seq<Answer>
  requires |f| == |as_|
{
  seq(|as_|, i requires 0 <= i < |as_| => if as_[i].Missing? then f[i] else as_[i].answer)
}

function Constant(n: nat, a: Answer): seq<Answer> { seq(n, _ => a) }

// The two readings `aggregate` takes.
function Worst(as_: seq<Assessment>): seq<Answer> { Fill(as_, Constant(|as_|, Answer(true, 1.0))) }
function Best(as_: seq<Assessment>): seq<Answer> { Fill(as_, Constant(|as_|, Answer(false, 0.0))) }

ghost predicate Valid(as_: seq<Assessment>)
{
  |as_| > 0 && forall i :: 0 <= i < |as_| && as_[i].Given? ==> InRange(as_[i].answer)
}

ghost predicate ValidFill(f: seq<Answer>)
{
  forall i :: 0 <= i < |f| ==> InRange(f[i])
}

// ---- Monotonicity ----

ghost predicate Le(a: seq<Answer>, b: seq<Answer>)
{
  |a| == |b| && forall i :: 0 <= i < |a| ==> (a[i].flag ==> b[i].flag) && a[i].score <= b[i].score
}

lemma MaxMono(a: seq<Answer>, b: seq<Answer>)
  requires Le(a, b)
  ensures MaxScore(a) <= MaxScore(b)
  decreases |a|
{
  if |a| > 0 { MaxMono(a[1..], b[1..]); }
}

lemma MinMono(a: seq<Answer>, b: seq<Answer>)
  requires Le(a, b) && |a| > 0
  ensures MinScore(a) <= MinScore(b)
  decreases |a|
{
  if |a| > 1 { MinMono(a[1..], b[1..]); }
}

lemma SumMono(a: seq<Answer>, b: seq<Answer>)
  requires Le(a, b)
  ensures Sum(a) <= Sum(b)
  decreases |a|
{
  if |a| > 0 { SumMono(a[1..], b[1..]); }
}

lemma VoteMono(a: seq<Answer>, b: seq<Answer>, agg: Aggregator)
  requires Le(a, b) && |a| > 0
  ensures Vote(a, agg) ==> Vote(b, agg)
{
  match agg
  case Any =>
    if AnyFlag(a) { var i :| 0 <= i < |a| && a[i].flag; assert b[i].flag; }
  case All =>
  case Score(r, t, strict) =>
    match r
    case Max => MaxMono(a, b);
    case Min => MinMono(a, b);
    case Mean =>
      SumMono(a, b);
      var n := |a| as real;
      assert Sum(a) / n <= Sum(b) / n by {
        assert n > 0.0;
      }
}

// Every filling lies between the two readings.
lemma Between(as_: seq<Assessment>, f: seq<Answer>)
  requires |f| == |as_| && ValidFill(f)
  ensures Le(Best(as_), Fill(as_, f)) && Le(Fill(as_, f), Worst(as_))
{
}

// ---- The rule ----

// When the readings agree, every possible set of missing answers gives that vote.
lemma AgreeingReadingsAreSound(as_: seq<Assessment>, agg: Aggregator, f: seq<Answer>)
  requires Valid(as_) && |f| == |as_| && ValidFill(f)
  requires Vote(Worst(as_), agg) == Vote(Best(as_), agg)
  ensures Vote(Fill(as_, f), agg) == Vote(Worst(as_), agg)
{
  Between(as_, f);
  VoteMono(Best(as_), Fill(as_, f), agg);
  VoteMono(Fill(as_, f), Worst(as_), agg);
}

// When they disagree, both outcomes are reachable: inconclusive is the honest answer.
lemma DisagreeingReadingsAreGenuine(as_: seq<Assessment>, agg: Aggregator)
  requires Valid(as_)
  requires Vote(Worst(as_), agg) != Vote(Best(as_), agg)
  ensures exists f :: |f| == |as_| && ValidFill(f) && Vote(Fill(as_, f), agg)
  ensures exists f :: |f| == |as_| && ValidFill(f) && !Vote(Fill(as_, f), agg)
{
  var hi := Constant(|as_|, Answer(true, 1.0));
  var lo := Constant(|as_|, Answer(false, 0.0));
  assert ValidFill(hi) && ValidFill(lo);
  VoteMono(Best(as_), Worst(as_), agg);
  assert Vote(Fill(as_, hi), agg);
  assert !Vote(Fill(as_, lo), agg);
}

// With nothing missing, the readings are the answers themselves.
lemma NothingMissing(as_: seq<Assessment>)
  requires forall i :: 0 <= i < |as_| ==> as_[i].Given?
  ensures Worst(as_) == Best(as_)
{
}

// The documented special cases. Under "any", one conclusive flag decides;
// under "all", one conclusive clean decides.
lemma OneFlagDecidesAny(as_: seq<Assessment>, i: int)
  requires Valid(as_) && 0 <= i < |as_| && as_[i].Given? && as_[i].answer.flag
  ensures Vote(Worst(as_), Any) && Vote(Best(as_), Any)
{
  assert Best(as_)[i].flag && Worst(as_)[i].flag;
  assert AnyFlag(Best(as_)) && AnyFlag(Worst(as_));
}

lemma OneCleanDecidesAll(as_: seq<Assessment>, i: int)
  requires Valid(as_) && 0 <= i < |as_| && as_[i].Given? && !as_[i].answer.flag
  ensures !Vote(Worst(as_), All) && !Vote(Best(as_), All)
{
  assert !Worst(as_)[i].flag && !Best(as_)[i].flag;
  assert !AllFlag(Worst(as_)) && !AllFlag(Best(as_));
}

// Why monotonicity is needed. "Exactly one flag" is not monotone. With two
// missing answers, the worst reading has two flags (no) and the best has none
// (no): the readings agree on "not flagged", yet one flag and one clean, which
// the providers could have returned, says "flagged".
predicate ExactlyOne(rs: seq<Answer>) { |set i | 0 <= i < |rs| && rs[i].flag| == 1 }

lemma NonMonotoneVoteBreaksTheRule()
  ensures var as_ := [Missing, Missing];
          var f := [Answer(true, 1.0), Answer(false, 0.0)];
          !ExactlyOne(Worst(as_)) && !ExactlyOne(Best(as_)) && ExactlyOne(Fill(as_, f))
{
  var as_ := [Missing, Missing];
  var w := Worst(as_);
  var b := Best(as_);
  var f := Fill(as_, [Answer(true, 1.0), Answer(false, 0.0)]);
  assert (set i | 0 <= i < |w| && w[i].flag) == {0, 1};
  assert (set i | 0 <= i < |b| && b[i].flag) == {};
  assert (set i | 0 <= i < |f| && f[i].flag) == {0};
}
