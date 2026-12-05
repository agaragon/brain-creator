# Brain maintenance method

The brain is the source of truth about the project's domain and business rules. Maintaining it does not depend on
how it was created: this applies to a brain generated from code, written by hand or inherited from another team.
The format conventions are in `CONVENTIONS.md`, at the root of the brain.

## Principles
- Propose before saving: say which document changes, what changes and why, and wait for approval.
- One rule per document, in business language.
- Only mark `confirmed` what a person validated. What you deduced goes in as `draft` / `inferred`.
- Do not delete knowledge: what no longer applies becomes `obsolete`.
- Small, frequent changes are better than big reviews.
- Write document content in the language the team uses (look at existing documents; ask if unclear).

## Start
Call `brain_status`. If no brain is linked, explain the options it gives and stop.
Then identify what the user wants and follow the matching activity. If it is not clear, offer the four.

## Activities

### Incorporate feedback or new knowledge
1. Find the affected documents (`search_brain`, `list_documents`, `get_document`).
2. If the feedback contradicts what is written and the code is available, check the code to point out the
   divergence: the brain may be out of date, or the code may have a bug. Do not decide on your own which is right.
3. Propose the changes; after approval, use `save_document` with origin `user`, `mark_obsolete` for what no longer
   applies, and create new documents when needed.

### Review drafts
1. `list_documents` with `status: draft`, prioritizing contexts and rules.
2. Present a few at a time (up to 5), summarized, and ask whether they are correct.
3. Fix them according to the answers and `confirm_document` what was validated.

### Check drift against the code
1. `check_drift` lists documents whose evidence disappeared or changed after their last update.
2. For each item, read the current code and compare it with the document.
3. Propose the update (or `obsolete`) and confirm with the user.

### Answer business questions
Check the brain before the code. Cite the documents used, say when the answer relies on drafts and, if the brain
does not cover the question, say so and offer to record what is found.

## Wrap-up
Run `validate_brain` and fix the errors. If the brain is its own Git repository (`brain_is_git_repo`), ask whether
you may commit and push the changes. End with a summary of what changed.
