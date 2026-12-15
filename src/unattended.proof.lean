import «unattended.def»

set_option velvet.semantics.termination "total"

prove_correct decideUnattendedWrite by
  velvet_vcgen [decideUnattendedWrite] with (expose_names; try finish [Pure.decideUnattendedWrite])
  all_goals
    simp only [Pure.decideUnattendedWrite]
    cases grant with
    | none => by_cases h : declared.contains (capabilityFor tool) <;> simp_all
    | some g => cases g <;> by_cases h : declared.contains (capabilityFor tool) <;> simp_all
