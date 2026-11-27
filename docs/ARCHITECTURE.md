# Architecture

The layers, the architectural patterns, the data flow and the technical details of the codebase.

Indexed from `AGENTS.md`. Moved verbatim from the former `CLAUDE.md` (2026-11-26); only references to that file were updated.

## Architecture Overview

The codebase implements **Hexagonal Architecture** (Ports & Adapters) with clear separation between domain, application, and infrastructure layers.

### Layer Structure

```
┌─────────────────────────────────────┐
│   UI LAYER (Pages)                  │  Route handlers, minimal logic
└─────────────────────────────────────┘
              ↓
┌─────────────────────────────────────┐
│   FEATURE LAYER (Components)        │  Connected feature components
└─────────────────────────────────────┘
              ↓
┌─────────────────────────────────────┐
│   APPLICATION LAYER (Use Cases)     │  Business logic orchestration
└─────────────────────────────────────┘
              ↓
┌─────────────────────────────────────┐
│   DOMAIN LAYER (Ports & Entities)   │  Core business rules, interfaces
└─────────────────────────────────────┘
              ↑ (implements)
┌─────────────────────────────────────┐
│   INFRASTRUCTURE (Adapters)         │  HTTP, virtualization, React hooks
└─────────────────────────────────────┘
```

### Key Architectural Patterns

**1. Ports and Adapters**

- Infrastructure depends on Domain (implements the interfaces)
- Domain defines interfaces (ports) for external dependencies
- Infrastructure provides concrete implementations (adapters)
- Example: `PokemonRepository` (port) ← `HttpPokemonRepository` (adapter)

**2. Dependency Injection**

- Configuration injected into hooks for testability
- Example: `useVirtualGridList(items, { config, breakpoints })`

**3. Value Objects**

- Immutable domain concepts that prevent "primitive obsession"
- Examples: `PokemonType`, `PokemonReference`, `PokemonByName`
- Self-validating with encapsulated business rules

**4. Rich Domain Entities (Classes, not Interfaces)**

Entities are **classes** (not interfaces) to encapsulate behavior alongside data.

**Example of a rich entity (with behavior):**

```typescript
// ✅ Rich entity encapsulates behavior
export class PokemonListItem {
	constructor(
		public readonly id: string,
		public readonly name: string,
		public height: number,
		public imageUrl: string
	) {}

	// Behavior lives in the entity
	getSizeCategory(): 'small' | 'medium' | 'large' {
		if (this.height < 10) return 'small'
		if (this.height <= 20) return 'medium'
		return 'large'
	}

	isBossTier(): boolean {
		return this.height > 30
	}
}
```

**⚠️ Note**: This is an **example** of what a rich entity LOOKS like, **not the current project state**. In this project, entities are currently simple data containers without behavior (no `getSizeCategory()` or `isBossTier()` methods exist). If these methods are needed in the future, they would be added using TDD (test first).

**Why classes instead of interfaces:**

- Centralizes domain logic (single source of truth for "what is large")
- Encapsulates validation and business rules
- Prevents duplication across UI components
- Testeable without rendering components
- Future behavior can be added without breaking contracts

**Domain-layer tests don't need React (when entities have behavior):**

```typescript
// Pure domain logic test, no framework needed
// (This example shows testing a rich entity - only write if entity HAS behavior)
it('should classify large pokemon correctly', () => {
	const onix = new PokemonListItem('3', 'onix', 88, 'img.png')

	expect(onix.getSizeCategory()).toBe('large')
	expect(onix.isBossTier()).toBe(true)
})
```

**⚠️ Important**: This test only exists if `getSizeCategory()` and `isBossTier()` methods exist on the entity. Currently, project entities are simple data containers with no such methods, so no domain tests exist.

**5. View as a Humble Object**

React components are "humble" — they don't contain business logic, only rendering decisions:

```typescript
// ✅ Humble component: delegates all logic to hooks
const PokemonList = () => {
  const { pokemonList, isLoading, sortByHeight } = usePokemonList(selectedType);

  // Only orchestrates hooks and renders
  const sortedList = isSortedByHeight ? sortByHeight(pokemonList) : pokemonList;
  const { visibleItems, totalHeight } = useVirtualGridList(sortedList, config);

  return <ul>{visibleItems.map(...)}</ul>;
};
```

**Compare with non-humble (before):**

```typescript
// ❌ Non-humble: business logic mixed with rendering
const PokemonListBad = () => {
  const [list, setList] = useState([]);

  useEffect(() => {
    // Business logic should not be here
    fetch(url).then(data => {
      const sorted = data.sort((a, b) => a.height - b.height);
      setList(sorted);
    });
  }, []);

  return <ul>{list.map(...)}</ul>;
};
```

**Why humble objects matter:**

- Infrastructure complexity is hidden in hooks (HttpClient, Repository, ViewModel)
- Components become simple "orchestrators" not "doers"
- Easy to test UI through user behavior (outside-in testing from pages)
- Easy to refactor UI without touching business logic

**6. DTO Mapping**

- HTTP responses mapped to domain entities in adapter layer
- Mappers transform raw API data to domain value objects
- Creates a boundary between external API contracts and internal domain model

**7. URL-Based State**

- React Router's `useSearchParams` for Pokemon type selection
- No global state management (Redux/MobX)

**8. Shared Infrastructure Agnosticism**

Shared infrastructure (`/src/infrastructure/`) must NEVER know about specific features (`/src/features/`).

**Shared infrastructure MUST NOT:**

- ❌ Import from feature directories
- ❌ Reference specific slice names, action types, or feature properties
- ❌ Have hard-coded feature logic
- ❌ Assume feature implementation details
- ❌ Create tight coupling to feature structure

**Instead, use configuration-based patterns:**

```typescript
// ❌ BAD: Infrastructure knows about 'listPreferences' feature
export const middleware = (store) => (next) => (action) => {
	const result = next(action)
	if (action.type?.startsWith('listPreferences/')) {
		// ← Hard-coded feature name
		const dataToSave = {
			listPreferences: store.getState().listPreferences // ← Feature-specific
		}
		localStorage.setItem(key, JSON.stringify(dataToSave))
	}
	return result
}

// ✅ GOOD: Infrastructure accepts configuration from feature layer
export const createPersistenceMiddleware = (config: {
	storageKey: string
	slicesToPersist: string[] // Features decide what to persist
}) => {
	return (store) => (next) => (action) => {
		const result = next(action)
		if (config.slicesToPersist.some((slice) => action.type?.startsWith(`${slice}/`))) {
			const dataToSave = config.slicesToPersist.reduce(
				(acc, slice) => ({
					...acc,
					[slice]: store.getState()[slice]
				}),
				{}
			)
			localStorage.setItem(config.storageKey, JSON.stringify(dataToSave))
		}
		return result
	}
}

// Feature layer configures infrastructure
const persistenceMiddleware = createPersistenceMiddleware({
	storageKey: '__pokemon-dashboard__',
	slicesToPersist: ['listPreferences']
})
```

**Why this matters:**

- **Reusability**: Same middleware works for ANY feature
- **Decoupling**: Shared code independent from feature changes
- **Testability**: Infrastructure tested without feature knowledge
- **Scalability**: Adding new features doesn't modify shared infrastructure
- **Clean Architecture**: Respects Dependency Rule

**9. Layer-Level Index Exports**

Each layer within a feature MUST have an `index.ts` file that re-exports all public modules. This provides clean import paths and encapsulates internal structure.

**Required index files per feature:**

```
src/features/{feature-name}/
├── domain/
│   ├── index.ts              ← Re-exports all domain sublayers
│   ├── entities/
│   │   ├── index.ts          ← Re-exports all entities
│   │   └── EntityName.ts
│   ├── value-objects/
│   │   ├── index.ts          ← Re-exports all value objects
│   │   └── ValueObjectName.ts
│   ├── ports/
│   │   ├── index.ts          ← Re-exports all ports (use `export type` for interfaces)
│   │   └── RepositoryName.ts
│   └── constants.ts
```

**Pattern for each index file:**

```typescript
// domain/entities/index.ts
export { PokemonDetail } from './PokemonDetail'
export { EvolutionChain } from './EvolutionChain'

// domain/value-objects/index.ts
export { PokemonStat } from './PokemonStat'
export { PokemonReference } from './PokemonReference'

// domain/ports/index.ts (use `export type` for interfaces)
export type { PokemonDetailRepository } from './PokemonDetailRepository'

// domain/index.ts (aggregates all sublayers)
export * from './entities'
export * from './value-objects'
export * from './ports'
export * from './constants'
```

**Benefits:**

- **Clean imports**: `import { PokemonDetail, PokemonStat } from "../domain"` instead of deep paths
- **Encapsulation**: Internal file structure can change without breaking imports
- **Discoverability**: Single entry point shows all public APIs
- **Refactoring safety**: Move files within layer without updating external imports

**Rules:**

- ✅ Always use `export type` for interfaces (ports)
- ✅ Export classes and constants with regular `export`
- ✅ Domain index re-exports from all sublayer indexes
- ❌ Never export internal/private implementations
- ❌ Never have circular dependencies between index files

## Data Flow

```
User Action → Component → Hook → Use Case → Repository (port) →
HTTP Adapter → Fetch API → PokeAPI → DTO Mapping → Domain Entity →
React State → UI Render
```

### API Integration Pattern

1. `FetchHttpClient` wraps native fetch API
2. `HttpPokemonRepository` uses `HttpClient` to fetch data
3. `GetPokemonListUseCase` orchestrates:
   - Calls `repository.findAllByType(type)` for Pokemon list
   - Maps each to get details via `repository.findDetailsByName(name)`
   - Uses `Promise.all()` for parallel fetching
   - Maps DTOs to domain entities via `mapToDomainList()`
4. Error handling propagates through layers

## Important Technical Details

### Path Aliases

Configured in `vite.config.js`:

```typescript
$components → ./src/components
$lib → ./src/lib
```

### TypeScript Configuration

- Strict mode enabled
- `noUnusedLocals` and `noUnusedParameters` enforced
- `moduleResolution: "bundler"` for Vite compatibility

### Error Handling Chain

- HTTP errors → `FetchHttpClient` throws
- Repository propagates → Use case propagates
- Hook catches in try/catch → Sets error state
- UI displays error

### ID Generation Pattern

Domain defines `IdGenerator` interface, infrastructure provides `UuidGenerator`:

```typescript
// Domain
export interface IdGenerator {
	generate(): string
}

// Infrastructure
export class UuidGenerator implements IdGenerator {
	generate(): string {
		return uuidv4()
	}
}
```

## Development status as last written (outdated)

> Kept as found when this file was split. It is out of date: the branch and the PR base named here are not the current ones. The git workflow in `AGENTS.md` wins, and the project steps are in `ROADMAP.md`.

**Branch**: `refactor-list-to-hexagonal`
**Main Branch**: `front` (use for PRs)

Recent refactoring focused on:

- Extracting domain constants
- Injecting configuration for testability
- Implementing hexagonal architecture
- Improving separation of concerns

### Features Status

**Complete**:

- Pokemon type selection
- Virtualized Pokemon list with responsive grid
- Pokemon detail pages
- Height-based sorting
- Evolution chain navigation
- Type-based navigation

**In Development**:

- Pokemon filtering capabilities
- Pokemon comparison charts (2 Pokemon stats)
- Move-based analysis with type distribution
