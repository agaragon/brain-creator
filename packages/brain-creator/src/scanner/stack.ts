import { promises as fs } from "node:fs";
import path from "node:path";

export interface StackInfo {
  manifestos: string[];
  linguagens: string[];
  frameworks: string[];
}

const MANIFESTS: Record<string, string> = {
  "package.json": "JavaScript/TypeScript",
  "pyproject.toml": "Python",
  "requirements.txt": "Python",
  "Pipfile": "Python",
  "pom.xml": "Java/Kotlin (Maven)",
  "build.gradle": "Java/Kotlin (Gradle)",
  "build.gradle.kts": "Kotlin (Gradle)",
  "go.mod": "Go",
  "Gemfile": "Ruby",
  "composer.json": "PHP",
  "Cargo.toml": "Rust",
  "mix.exs": "Elixir",
  "pubspec.yaml": "Dart",
};

/** Bibliotecas que revelam como o domínio é modelado. */
const FRAMEWORK_HINTS: [RegExp, string][] = [
  [/@nestjs\/core/, "NestJS"], [/"express"/, "Express"], [/"fastify"/, "Fastify"],
  [/"next"/, "Next.js"], [/"@angular\/core"/, "Angular"], [/"react"/, "React"], [/"vue"/, "Vue"],
  [/prisma/, "Prisma"], [/typeorm/, "TypeORM"], [/sequelize/, "Sequelize"], [/mongoose/, "Mongoose"],
  [/drizzle-orm/, "Drizzle"], [/mikro-orm/, "MikroORM"],
  [/django/i, "Django"], [/fastapi/i, "FastAPI"], [/flask/i, "Flask"], [/sqlalchemy/i, "SQLAlchemy"],
  [/pydantic/i, "Pydantic"],
  [/spring-boot/, "Spring Boot"], [/hibernate|jakarta\.persistence|spring-boot-starter-data-jpa/, "JPA/Hibernate"],
  [/axon/i, "Axon"],
  [/rails/, "Rails"], [/laravel/, "Laravel"], [/doctrine/, "Doctrine"],
  [/gorm\.io/, "GORM"], [/gin-gonic/, "Gin"], [/ent(go)?\.io/, "Ent"],
  [/phoenix/, "Phoenix"], [/ecto/, "Ecto"],
];

export async function detectStack(base: string, files: string[]): Promise<StackInfo> {
  const manifests = files.filter((f) => MANIFESTS[path.posix.basename(f)] && f.split("/").length <= 3);
  const langs = new Set<string>();
  const frameworks = new Set<string>();
  for (const m of manifests.slice(0, 20)) {
    langs.add(MANIFESTS[path.posix.basename(m)]!);
    let text = "";
    try {
      text = await fs.readFile(path.join(base, m), "utf8");
    } catch {
      continue;
    }
    for (const [re, name] of FRAMEWORK_HINTS) if (re.test(text)) frameworks.add(name);
  }
  if (files.some((f) => f.endsWith(".csproj") || f.endsWith(".sln"))) langs.add("C#/.NET");
  if (files.some((f) => f.endsWith("schema.prisma"))) frameworks.add("Prisma");
  return { manifestos: manifests, linguagens: [...langs], frameworks: [...frameworks] };
}
