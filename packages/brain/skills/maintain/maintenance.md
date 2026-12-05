# Brain maintenance method

The brain is the source of truth about the project's domain and business rules. Maintaining it does not depend on
how it was created: this applies to a brain generated from code, written by hand or inherited from another team.
The format conventions are in `CONVENTIONS.md`, at the root of the brain.

## Principles
- Propose before saving: say which document changes, what changes and why, and wait for approval.
- One rule per document, in business language.
- Only mark `confirmed` what a person validated. What you deduced goes in as `draft` / `inferred`.
- Do not delete knowledge: what no longer applies becomes `obsolete` (and its replacement `supersedes` it).
- Each concept is a folder: `main.md` stays concise (about 500 words at most); examples, edge cases, history and
  other supporting material go in detail files of the folder (`save_detail`). When a change would make `main.md`
  long, move material to a detail instead, and link it from `main.md`. When reading, open details only if needed.
- Keep the graph connected: link new documents with typed `relations` (`get_template` lists the ones each type
  uses) and add new synonyms to the glossary term they belong to.
- Small, frequent changes are better than big reviews.
- Write document content in the language the team uses (look at existing documents; ask if unclear).

## Start
Call `brain_status`. If no brain is linked, explain the options it gives and stop. If it reports
`outdated_format`, offer the upgrade: `init_brain` moves every document into its own folder; deliver it as its own
pull request (`submit_changes`, title `chore: upgrade the brain format`) before any other change.
Then identify what the user wants and follow the matching activity. If it is not clear, offer the four.

## Activities

### Incorporate feedback or new knowledge
1. Find the affected documents: `search_brain`, then `explore` the hits to reach what is connected to them (a
   changed rule may affect the aggregate it `applies_to` and the use cases that `use` it). When the feedback is
   about code, start with `find_by_code`.
2. If the feedback contradicts what is written and the code is available, check the code to point out the
   divergence: the brain may be out of date, or the code may have a bug. Do not decide on your own which is right.
3. Propose the changes; after approval, use `save_document` with origin `user`, `mark_obsolete` for what no longer
   applies, and create new documents when needed.

### Review drafts
1. `list_documents` with `status: draft`, prioritizing contexts and rules.
2. Present a few at a time (up to 5), summarized, and ask whether they are correct.
3. Fix them according to the answers and `confirm_document` what was validated.

### Check drift against the code
1. `check_drift` lists documents whose evidence disappeared or changed after their last update. For a code
   change in progress (a diff or a list of files), `find_by_code` on each path gives the same starting point.
2. For each item, read the current code and compare it with the document.
3. Propose the update (or `obsolete`) and confirm with the user.

### Answer business questions
Check the brain before the code: `search_brain` for the entry points, `explore` to follow relations when the
question spans documents ("which rules constrain an order?", "who reacts to this event?"), and `find_by_code`
for questions about a file ("what business rules does this code implement?"). Cite the documents used, say when the answer relies on drafts and, if the brain
does not cover the question, say so and offer to record what is found.

## How changes are delivered
Maintenance changes never go straight to the default branch (`main`/`master`): they go through a pull request,
and anyone may approve it.
1. Save the approved changes with the tools (`save_document`, `confirm_document`, `mark_obsolete`).
2. Run `validate_brain` and fix the errors.
3. Call `submit_changes` with a title `<type>(<context>): <summary>` and a description of what changed, why
   (feedback, drift or review) and the evidence. Group related changes in one pull request; unrelated changes go
   in separate pull requests (submit after each group).
4. Share the pull request link with the user.

Never push the default branch yourself, not even when asked to "just push": explain the policy and open the pull
request instead.

## Wrap-up
End with a summary of what changed and the pull request links.
