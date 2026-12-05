/**
 * Heuristics based only on file paths/names, pointing at where business
 * knowledge probably lives.
 */
export type SignalCategory =
  | "documentation"
  | "model"
  | "rules"
  | "events"
  | "application"
  | "interfaces"
  | "persistence"
  | "tests";

const RULES: [SignalCategory, RegExp][] = [
  ["documentation", /(^|\/)(readme|contributing|glossary|glossario|domain|adr-?\d*[^/]*)\.(md|mdx|rst|txt|adoc)$/i],
  ["documentation", /(^|\/)(docs?|adr|adrs|decisions|documentation|wiki)\/.+\.(md|mdx|rst|txt|adoc)$/i],

  ["model", /(^|\/)(domain|domains|entities|entity|models?|aggregates?|valueobjects?|value-objects|core)\/[^/]+\.\w+$/i],
  ["model", /\.(entity|model|aggregate|vo|valueobject)\.\w+$/i],
  ["model", /(^|\/)models\.py$/i],
  ["model", /\.(prisma|graphql|gql|proto|avsc)$/i],
  ["model", /(^|\/)app\/models\/.+\.rb$/i],

  ["rules", /(^|\/)(rules?|policies|policy|specifications?|specs?|validators?|validations?|invariants?|guards?)\/[^/]+\.\w+$/i],
  ["rules", /(Rule|Policy|Specification|Validator|Validation|Guard|Invariant)s?\.\w+$/],
  ["rules", /[._-](rule|policy|spec|validator|validation)s?\.\w+$/i],

  ["events", /(^|\/)(events?|domain-events|messages|listeners|subscribers|consumers)\/[^/]+\.\w+$/i],
  ["events", /(Event|Listener|Subscriber|Consumer)\.\w+$/],
  ["events", /\.(event|listener|subscriber|consumer)\.\w+$/i],

  ["application", /(^|\/)(use-?cases?|usecases|application|services?|commands?|queries|handlers?|interactors?|workflows?|sagas?)\/[^/]+\.\w+$/i],
  ["application", /(UseCase|Service|Command|Handler|Interactor|Saga)\.\w+$/],
  ["application", /\.(use-?case|service|command|handler)\.\w+$/i],

  ["interfaces", /(^|\/)(controllers?|routes?|resolvers?|endpoints?|api|views)\/[^/]+\.\w+$/i],
  ["interfaces", /(Controller|Resolver|Endpoint)\.\w+$/],
  ["interfaces", /(openapi|swagger)[^/]*\.(ya?ml|json)$/i],

  ["persistence", /(^|\/)(migrations?|migrate|schema|db|database|repositories|repository)\/[^/]+\.\w+$/i],
  ["persistence", /(Repository|Repo|Dao)\.\w+$/],
  ["persistence", /\.(sql|repository)\.?\w*$/i],
  ["persistence", /(^|\/)schema\.(rb|prisma|sql)$/i],

  ["tests", /(^|\/)(tests?|spec|__tests__|features)\/.+\.\w+$/i],
  ["tests", /[._-](test|spec)\.\w+$/i],
  ["tests", /\.feature$/i],
];

const CODE_OR_DOC = /\.(ts|tsx|js|jsx|mjs|cjs|py|rb|java|kt|kts|scala|go|rs|cs|fs|php|ex|exs|clj|swift|dart|sql|prisma|graphql|gql|proto|avsc|feature|md|mdx|rst|txt|adoc|ya?ml|json)$/i;

export function classify(file: string): SignalCategory[] {
  if (!CODE_OR_DOC.test(file)) return [];
  const cats = new Set<SignalCategory>();
  for (const [cat, re] of RULES) if (re.test(file)) cats.add(cat);
  // JSON/YAML only matter as API contracts (openapi/swagger)
  if (/\.(json|ya?ml)$/i.test(file) && !cats.has("interfaces")) return [];
  return [...cats];
}
