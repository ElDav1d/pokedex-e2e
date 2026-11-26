# React hook architecture

Separation of concerns in hooks, component humility, and the dependency injection pattern with overloads (with its checklist, decision tree and golden hook).

Indexed from `AGENTS.md`. Moved verbatim from the former `CLAUDE.md` (2026-11-26); only references to that file were updated.

## React Hook Architecture

### Hook Design: Separation of Concerns

Hooks should each have a **single, well-defined responsibility**. Do NOT combine unrelated concerns into one hook.

**✅ Correct: Separate hooks for separate concerns**

```typescript
// Hook 1: Data fetching and business logic
const { pokemonList, isLoading, isError, sortByHeight } = usePokemonList('grass')

// Hook 2: Performance optimization (virtualization)
const { visibleItems, totalHeight } = useVirtualGridList(pokemonList, {
	config: pokemonListConfig,
	breakpoints: responsiveBreakpoints
})

// Component composes them
const sortedList = isSortedByHeight ? sortByHeight(pokemonList) : pokemonList
const { visibleItems, totalHeight } = useVirtualGridList(sortedList, config)
```

**❌ Avoid: Combining unrelated concerns**

```typescript
// BAD: One hook doing 3+ things
const { visibleItems, totalHeight, pokemonList, sortByHeight, isLoading } = usePokemonListWithVirtualization('grass', config)
// ↑ Data fetching + sorting + virtualization = too many responsibilities
```

### Why Separation Matters

| Aspect              | Benefit                                                   |
| ------------------- | --------------------------------------------------------- |
| **Testability**     | Test each hook independently with different props         |
| **Reusability**     | Use `useVirtualGridList` with any array, not just Pokemon |
| **Maintainability** | Changes to one concern don't affect others                |
| **Clarity**         | Each hook's purpose is obvious from its name              |
| **Composability**   | Easy to add/remove concerns (sorting, filtering, etc.)    |

### Component Humility: Hook Orchestration

Components may orchestrate **multiple hooks** while remaining "humble" if they don't:

- Instantiate infrastructure (HTTP clients, repositories)
- Implement business logic (use hooks for that)
- Import application-layer classes directly

**✅ Humble component:**

```typescript
const { pokemonList, sortByHeight } = usePokemonList(type)
const sortedList = isSortedByHeight ? sortByHeight(pokemonList) : pokemonList
const { visibleItems, totalHeight } = useVirtualGridList(sortedList, config)
// All infrastructure is hidden inside hooks, not in component
```

**❌ Not humble:**

```typescript
const repository = new HttpPokemonRepository(httpClient) // ❌ Infrastructure in component
const { pokemonList } = usePokemonList(type, repository)
const sorted = viewModel.sortPokemonList(pokemonList) // ❌ Business logic in component
```

## React Hook Architecture: Dependency Injection Pattern

### Hook Design: Overloads for Production and Testing

**CRITICAL PATTERN:** All hooks that create infrastructure (repositories, clients, services) MUST support dependency injection for testing while remaining simple for production use.

### Correct Pattern: Function Overloads

```typescript
// ✅ CORRECT: Overloaded hook with dependency injection

interface UseFeatureResult {
	// ← Follow naming convention: Use{HookName}Result
	data: DataType[]
	isLoading: boolean
	isError: boolean
}

// Overload 1: Production use (no parameters or simple flags)
function useFeature(): UseFeatureResult
function useFeature(flag?: boolean): UseFeatureResult

// Overload 2: Testing use (inject repository)
function useFeature(repository: FeatureRepository): UseFeatureResult

// Implementation
function useFeature(secondParam?: boolean | FeatureRepository): UseFeatureResult {
	const [data, setData] = useState<DataType[]>([])
	const [isLoading, setIsLoading] = useState(false)
	const [isError, setIsError] = useState(false)

	// Determine if repository was injected
	const isRepositoryInjected = secondParam && typeof secondParam === 'object' && 'findAll' in secondParam // Check repository interface method

	// Setup infrastructure (only if not injected)
	const httpClient = useMemo(() => new FetchHttpClient(url.BASE), [])

	const repository = useMemo(() => {
		if (isRepositoryInjected) {
			return secondParam as FeatureRepository
		}
		return new HttpFeatureRepository(httpClient)
	}, [httpClient, isRepositoryInjected, secondParam])

	const viewModel = useMemo(() => new FeatureViewModel(repository), [repository])

	// Rest of hook logic...
	useEffect(() => {
		// Use viewModel to fetch data
	}, [viewModel])

	return { data, isLoading, isError }
}

export default useFeature
```

### Wrong Pattern: Force Injection from Component

```typescript
// ❌ WRONG: Component must create infrastructure

// Hook forces repository injection
export function useFeature(repository: FeatureRepository): UseFeatureResult {
	// ...
}

// Component must create infrastructure
const Component = () => {
	// ❌ Component creates infrastructure (violates separation)
	const repository = useMemo(() => new HttpFeatureRepository(url.BASE), [])

	const { data } = useFeature(repository)
	// ...
}
```

### Benefits of Overload Pattern

| Aspect          | With Overloads                                 | Without Overloads                          |
| --------------- | ---------------------------------------------- | ------------------------------------------ |
| **Production**  | Component calls `useFeature()` - simple        | Component must create repository - complex |
| **Testing**     | Test calls `useFeature(mockRepo)` - injectable | Cannot inject, must mock fetch globally    |
| **Separation**  | Infrastructure stays in hook                   | Infrastructure leaks to component          |
| **Reusability** | Hook self-contained                            | Component must know infrastructure details |

### When to Use This Pattern

✅ **USE overloads when:**

- Hook creates HTTP clients, repositories, or services
- Hook needs different behavior in production vs testing
- Hook orchestrates multiple infrastructure pieces

❌ **DON'T USE overloads when:**

- Hook only manages local state (useState, useReducer)
- Hook has no external dependencies
- Hook is pure UI logic (animations, refs, etc.)

### Examples in Project

**Correct implementations:**

- `src/features/pokemon-list/infrastructure/react/hooks/usePokemonList.ts` (lines 14-26)
- Pattern: Production accepts `selectedType` string, testing accepts `repository`

**Reference implementation to copy:**

```typescript
// Overload for component usage (no repository)
function usePokemonList(selectedType: string): UsePokemonListResult

// Overload for testing (with repository injection)
function usePokemonList(selectedType: string, repository: PokemonRepository): UsePokemonListResult

// Implementation combines both
function usePokemonList(selectedType: string, secondParam?: PokemonRepository): UsePokemonListResult {
	const isRepositoryInjected = secondParam && typeof secondParam === 'object' && 'findAllByType' in secondParam

	const httpClient = useMemo(() => new FetchHttpClient(url.BASE), [])

	const repository = useMemo(() => {
		if (isRepositoryInjected) {
			return secondParam
		}
		return new HttpPokemonRepository(httpClient, {
			typeEndpoint: url.TYPE,
			pokemonEndpoint: url.POKEMON
		})
	}, [httpClient, isRepositoryInjected, secondParam])

	// Use repository...
}
```

### Pre-Flight Checklist for New Hooks

Before implementing a new hook that uses infrastructure:

- [ ] Does this hook create repositories, clients, or services?
- [ ] Will I need to test this hook in isolation?
- [ ] Am I following the overload pattern from `usePokemonList`?
- [ ] Does the component call the hook WITHOUT creating infrastructure?
- [ ] Can I inject a mock repository in tests?

If you answered YES to questions 1-2 and NO to questions 3-5, you're implementing the wrong pattern.

### Quick Decision Tree

```
Does hook create infrastructure (repositories, clients)?
├─ NO → Simple hook, no overloads needed
└─ YES → Must use overload pattern
    ├─ Production: Hook creates infrastructure internally
    ├─ Testing: Inject mock repository
    └─ Component: Calls hook with no infrastructure params
```

### Reference Implementation ("Golden Hook")

**ALWAYS use `usePokemonList` as your reference when creating hooks with infrastructure.**

Before implementing a new hook that manages external dependencies:

- [ ] Read `src/features/pokemon-list/infrastructure/react/hooks/usePokemonList.ts`
- [ ] Copy the overload pattern exactly (production + testing signatures)
- [ ] Use the same dependency injection detection logic
- [ ] Verify your tests cover: happy path, loading state, error state (minimum 3 test scenarios)

**Why this approach matters:**

- **Consistency**: All infrastructure hooks follow the same proven pattern
- **Testability**: Isolated unit testing becomes straightforward with overloads
- **Maintainability**: New team members have a clear reference to follow
- **Quality**: Built-in reminder to test error states, not just happy paths
