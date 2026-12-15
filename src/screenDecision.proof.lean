import «screenDecision.def»

set_option velvet.semantics.termination "total"

prove_correct settles by
  velvet_vcgen [settles] with finish [Pure.settles]

prove_correct decideScreen by
  velvet_vcgen [decideScreen] with finish [Pure.decideScreen]

prove_correct combinePasses by
  velvet_vcgen [combinePasses] with finish
