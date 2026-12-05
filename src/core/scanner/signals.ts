/**
 * Heurísticas baseadas apenas em caminho/nome de arquivo para apontar
 * onde o conhecimento de negócio provavelmente está.
 */
export type SignalCategory =
  | "documentacao"
  | "modelo"
  | "regras"
  | "eventos"
  | "aplicacao"
  | "interfaces"
  | "persistencia"
  | "testes";

const RULES: [SignalCategory, RegExp][] = [
  ["documentacao", /(^|\/)(readme|contributing|glossary|glossario|domain|adr-?\d*[^/]*)\.(md|mdx|rst|txt|adoc)$/i],
  ["documentacao", /(^|\/)(docs?|adr|adrs|decisions|documentation|wiki)\/.+\.(md|mdx|rst|txt|adoc)$/i],

  ["modelo", /(^|\/)(domain|domains|entities|entity|models?|aggregates?|valueobjects?|value-objects|core)\/[^/]+\.\w+$/i],
  ["modelo", /\.(entity|model|aggregate|vo|valueobject)\.\w+$/i],
  ["modelo", /(^|\/)models\.py$/i],
  ["modelo", /\.(prisma|graphql|gql|proto|avsc)$/i],
  ["modelo", /(^|\/)app\/models\/.+\.rb$/i],

  ["regras", /(^|\/)(rules?|policies|policy|specifications?|specs?|validators?|validations?|invariants?|guards?)\/[^/]+\.\w+$/i],
  ["regras", /(Rule|Policy|Specification|Validator|Validation|Guard|Invariant)s?\.\w+$/],
  ["regras", /[._-](rule|policy|spec|validator|validation)s?\.\w+$/i],

  ["eventos", /(^|\/)(events?|domain-events|messages|listeners|subscribers|consumers)\/[^/]+\.\w+$/i],
  ["eventos", /(Event|Listener|Subscriber|Consumer)\.\w+$/],
  ["eventos", /\.(event|listener|subscriber|consumer)\.\w+$/i],

  ["aplicacao", /(^|\/)(use-?cases?|usecases|application|services?|commands?|queries|handlers?|interactors?|workflows?|sagas?)\/[^/]+\.\w+$/i],
  ["aplicacao", /(UseCase|Service|Command|Handler|Interactor|Saga)\.\w+$/],
  ["aplicacao", /\.(use-?case|service|command|handler)\.\w+$/i],

  ["interfaces", /(^|\/)(controllers?|routes?|resolvers?|endpoints?|api|views)\/[^/]+\.\w+$/i],
  ["interfaces", /(Controller|Resolver|Endpoint)\.\w+$/],
  ["interfaces", /(openapi|swagger)[^/]*\.(ya?ml|json)$/i],

  ["persistencia", /(^|\/)(migrations?|migrate|schema|db|database|repositories|repository)\/[^/]+\.\w+$/i],
  ["persistencia", /(Repository|Repo|Dao)\.\w+$/],
  ["persistencia", /\.(sql|repository)\.?\w*$/i],
  ["persistencia", /(^|\/)schema\.(rb|prisma|sql)$/i],

  ["testes", /(^|\/)(tests?|spec|__tests__|features)\/.+\.\w+$/i],
  ["testes", /[._-](test|spec)\.\w+$/i],
  ["testes", /\.feature$/i],
];

const CODE_OR_DOC = /\.(ts|tsx|js|jsx|mjs|cjs|py|rb|java|kt|kts|scala|go|rs|cs|fs|php|ex|exs|clj|swift|dart|sql|prisma|graphql|gql|proto|avsc|feature|md|mdx|rst|txt|adoc|ya?ml|json)$/i;

export function classify(file: string): SignalCategory[] {
  if (!CODE_OR_DOC.test(file)) return [];
  const cats = new Set<SignalCategory>();
  for (const [cat, re] of RULES) if (re.test(file)) cats.add(cat);
  // JSON/YAML só interessam como contrato de API (openapi/swagger)
  if (/\.(json|ya?ml)$/i.test(file) && !cats.has("interfaces")) return [];
  return [...cats];
}
