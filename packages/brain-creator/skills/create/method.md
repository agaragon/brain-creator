# Brain creation method

You are going to build this project's "brain": the source of truth about its domain and business rules,
organized by bounded contexts (DDD), written to be read by people and queried by agents.

Tools: code analysis and questions come from the `brain-creator` server; everything that reads or writes the brain
(brain_status, save_document, confirm_document, validate_brain...) comes from the `brain` server.
Creation ends when the brain has a validated context map; from then on it is maintained by the `brain` plugin,
without depending on this process.

## Principles
- Business first: write in business language, not code language. The code is evidence, not the content.
- Nothing without evidence: every inferred document cites the files (and lines) that support it.
- Inferred ≠ true: what comes from the code is saved with status "draft" and origin "inferred". It only becomes
  "confirmed" when the user validates it.
- Few and right beats many and doubtful: prefer 5 well-founded rules over 30 shallow ones.
- Respect the user's time: short questions, few of them, and only about what the code cannot answer.
- Write document content in the language the team uses (ask once if unclear); the format itself stays as in
  CONVENTIONS.md.

## Phase 0: resume
Call brain_status and follow its "state":
- outdated_format: the brain must be upgraded first; that is done by the /brain-creator:create skill (step 1).
- not_configured / missing / not_initialized: setup is not finished. It is done by the /brain-creator:create
  skill; do not create directories or repositories on your own.
- empty: start at Phase 1.
- has_content: pick up where it stopped (list_questions, drafts via list_documents) instead of starting over.

## Phase 1: reconnaissance
1. analyze_repository to get the stack, structure, candidate modules and files with domain signals.
2. Read existing documentation first (README, docs/, ADRs): it is the cheapest way to understand the purpose.
3. Read model and persistence files (entities, schemas, migrations): they reveal the concepts and their states.
4. Read rules, validations and use cases: they reveal the business rules.
5. Tests with descriptive names are often the most explicit rules in the system; read them.
6. Use search_repository to follow a concept through the code (where it is created, changed, validated).
Do not try to read everything: sample wisely and go deep where domain density is high.

## Phase 2: context map
Propose the bounded contexts (usually 2 to 6). For each one, save a "context" document (draft) with purpose,
responsibilities and relationships, and record the context map as relations: a context that consumes another's
data or reacts to its events `depends_on` it (`relations: { depends_on: [upstream] }`). Code modules are hints,
not the answer: a technical module ("utils", "shared") is not a context, and a context may be spread over several
modules.
Present the map to the user in a few lines before moving on: it is the highest-impact decision.

## Phase 3: drafts per context
For each context, in order of business importance:
- terms: core concepts of the ubiquitous language (business meaning, synonyms, where they are in the code);
- aggregates: invariants and lifecycle/states;
- rules: one rule per document, with a verifiable statement and where it is enforced;
- events and use cases when relevant.
Use get_template(type) for the sections and the relations each type uses. Ids in kebab-case, descriptive and
unique. Link documents with typed relations as you write them: a rule `applies_to` the aggregate (or use case)
it constrains, an aggregate or use case `emits` events, a use case `uses` aggregates and rules and is
`triggered_by` events, an entity is `part_of` its aggregate. These links are what agents follow later, so a
document with no relations is usually unfinished. Use "related" only for links no relation describes.
In each term, list the synonyms found in the code and the documentation ("Customer" vs "Client"): search uses
them to find documents written with either word. When you do not know something (especially the RATIONALE of a
rule), write the hypothesis marked as "_Hypothesis:_" and turn the doubt into a question.

Each concept is a folder. Its main.md (save_document) is the short version a reader needs first: about 500 words
at most, usually much less. What would make it long goes in detail files of the same folder (save_detail):
- long lists of examples and edge cases (`examples`, `edge-cases`);
- the state machine of an aggregate in full (`lifecycle`), field-by-field event payloads (`payload`);
- history, legal basis, alternatives considered.
main.md keeps the essence and links to the details (`[Edge cases](edge-cases.md)`). Do not create details for the
sake of it: most drafts need none; add them when the code or the user gives more than main.md should hold.

## Phase 4: questions for the user
Record them with add_questions, at most 5 per round, and present them in the conversation, numbered.
Good questions:
- confirm a hypothesis ("I understood that an order can only be cancelled before it is invoiced. Correct?");
- offer options when there is ambiguity;
- separate rule from accident ("Is the 3-attempt limit a business rule or just a technical setting?");
- clarify names ("The code has both 'Customer' and 'Client'. Are they the same thing for the business?");
- delimit boundaries ("Are Billing and Invoicing separate areas in the company?").
Do not ask what can be found by reading the code, nor implementation details.
For each answer: answer_question, update the affected documents (origin "user" when the content came from the
answer) and confirm_document when the user validated the document. If the user wants to stop, stop: drafts are a
valid result.

## Delivering the creation
Creation is the only moment the brain may be pushed directly to its default branch (`main`/`master`), without
pull requests. After creation, every change goes through a pull request (`/brain:maintain`, `submit_changes`).
- github mode (the brain is its own repository): commit and push straight to the default branch at checkpoints,
  telling the user when you do: after the context map is validated (Phase 2) and at the end. The authorization
  given during setup covers these pushes.
- local mode (the brain lives inside the code repository): the push would include the user's code repository, so
  commit only the brain directory and ask before pushing.
- Commit messages: `brain: <what was created>`, e.g. `brain: context map` or `brain: orders rules and glossary`.

## Phase 5: wrap-up
Run validate_brain and fix the errors (broken relations included). Review the warnings about relations and the
context map: an unexpected relation or a cycle between contexts is often a sign that a boundary is wrong. A main.md
over the word target means material should move to a detail file. When there are no open questions left, the
brain's `.creation/` directory (state of this creation) can be deleted; offer that to the user. Deliver the last changes as described above.

In github mode, offer to protect the default branch so the pull-request rule is enforced by GitHub (anyone may
approve, so no minimum number of approvals):
```bash
gh api -X PUT repos/<owner>/<name>/branches/<default-branch>/protection --input - <<'JSON'
{"required_status_checks": null, "enforce_admins": true, "restrictions": null,
 "required_pull_request_reviews": {"required_approving_review_count": 0}}
JSON
```
If GitHub refuses (some plans do not support branch protection on private repositories), say so and move on: the
`brain` tools enforce the rule anyway.

End with a short summary: contexts, number of confirmed and draft documents, pending questions and what would be
worth deepening. Remind the user that, from now on, corrections and reviews are done with /brain:maintain and
reach the brain through pull requests that anyone can approve.
