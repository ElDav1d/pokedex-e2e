# Naming and file organization

Naming conventions (DTOs, hook return interfaces) and where each kind of file goes. `NAMING_INCONSISTENCIES_ANALYSIS.md` lists the known exceptions.

Indexed from `AGENTS.md`. Moved verbatim from the former `CLAUDE.md` (2026-11-26); only references to that file were updated.

## Naming Conventions

Consistent naming patterns prevent confusion and improve code maintainability. Follow these conventions when creating new files and types.

### DTO Naming Pattern

**Rule:** Always use `Raw{Entity}` prefix for HTTP response DTOs (Data Transfer Objects).

**Why:** The `Raw` prefix clearly indicates unmapped API data that needs transformation to domain entities. This distinguishes DTOs from domain entities and maintains consistency across features.

**Examples:**

✅ **Correct:**

```typescript
// infrastructure/http/dto/PokemonDTO.ts
export interface RawPokemonItem {
	id: number
	name: string
	height: number
}

export interface RawPokemonReference {
	name: string
	url: string
}
```

❌ **Incorrect:**

```typescript
// Don't use Response suffix
export interface PokemonDetailResponse { ... }
export interface StatResponse { ... }
export interface TypeResponse { ... }
```

**When to apply:**

- All HTTP response interfaces in `infrastructure/http/dto/` directories
- Any data structure representing raw API responses before domain mapping

### Hook Return Interface Naming

**Rule:** Use `Use{HookName}Result` pattern for hook return type interfaces. Never use I-prefix.

**Why:** Modern TypeScript convention avoids I-prefix for interfaces. The `Result` suffix clearly indicates this is the return type of a hook, not the hook itself.

**Examples:**

✅ **Correct:**

```typescript
interface UsePokemonListResult {
  pokemonList: PokemonListItem[];
  isLoading: boolean;
  isError: boolean;
}

function usePokemonList(): UsePokemonListResult { ... }
```

```typescript
interface UseSelectPokemonTypeResult {
  selectedTypeParam: string | null;
  selectType: (type: string) => void;
}

function useSelectPokemonType(): UseSelectPokemonTypeResult { ... }
```

❌ **Incorrect:**

```typescript
// Don't use I-prefix (old convention)
interface IUsePokemonTypesReturn { ... }

// Don't use inconsistent suffixes
interface UsePokemonListData { ... }
interface UsePokemonListOutput { ... }
```

**When to apply:**

- All custom React hook return type interfaces
- Located in `infrastructure/react/hooks/` directories

### File Organization Rules

**Rule:** All feature code must live in proper layer directories. No orphaned files at feature root.

**Why:** Hexagonal architecture requires clear layer separation. Files at feature root violate this structure and create confusion about their purpose and dependencies.

**Allowed at feature root:**

- `index.ts` (public API exports)
- `__tests__/` directory (feature-level mocks)
- Layer directories: `domain/`, `application/`, `infrastructure/`, `ui/`

**Not allowed at feature root:**

- Entity files (`entities.ts`, `types.ts`)
- Helper files (`helpers.ts`, `utils.ts`)
- Any domain/application/infrastructure code

**Examples:**

✅ **Correct structure:**

```
src/features/pokemon-detail/
├── index.ts                              ✅ Public API
├── __tests__/                            ✅ Feature-level mocks
│   └── mocks.ts
├── domain/                               ✅ Layer directory
│   ├── entities/
│   │   └── EvolutionChain.ts
│   └── value-objects/
│       └── PokemonStat.ts
├── application/                          ✅ Layer directory
│   └── use-cases/
└── infrastructure/                       ✅ Layer directory
    └── http/
```

❌ **Incorrect structure:**

```
src/features/pokemon-detail/
├── index.ts
├── entities.ts                           ❌ Orphaned at root
├── helpers.ts                            ❌ Orphaned at root
├── IEvolutionChainLink.ts                ❌ Orphaned at root
└── domain/
    └── entities/
```

**When to apply:**

- All feature development
- When refactoring legacy code
- Before creating new files in a feature

**How to fix violations:**

- Move orphaned files to their proper layer directory
- If the file contains domain logic → `domain/entities/` or `domain/value-objects/`
- If the file contains DTOs → `infrastructure/http/dto/`
- If the file contains helpers → extract to proper layer or `infrastructure/`
