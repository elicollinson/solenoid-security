import Lake
open Lake DSL System

-- Lean proofs of the pure kernels, next to their TypeScript in src/.
-- LemmaScript and Velvet 2 are the checkouts scripts/verify-lean.sh makes in
-- .cache/. See VERIFICATION.md.
require LemmaScript from "../../.cache/lemmascript"

package SolenoidSecurityProofs

@[default_target]
lean_lib Proofs where
  srcDir := "../../src"
  roots := #[
    `«screenDecision.types», `«screenDecision.def», `«screenDecision.proof»,
    `«unattended.types», `«unattended.def», `«unattended.proof»
  ]
