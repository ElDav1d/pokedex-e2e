# TDD workflow for refactoring to hexagonal architecture

The full sequence, when to test each layer, the lean checklist, hook extraction, testing patterns by layer and debugging failing integration tests. Worked examples: `GUIDE_REFACTOR_HEXAGONAL_POKEMON_LIST.md` and `GUIDE_REFACTOR_HEXAGONAL_POKEMON_DETAIL.md`.

Indexed from `AGENTS.md`. Moved verbatim from the former `CLAUDE.md` (2026-11-26); only references to that file were updated.

## Complete TDD Workflow for Hexagonal Architecture Refactoring

When refactoring an existing feature to Hexagonal Architecture, follow this **layer-by-layer approach**. Apply TDD selectively based on complexity.

### Prerequisites (Must Be True):

- ✅ Page integration test exists and passes
- ✅ Feature works in production (logic in view/component)
- ✅ You understand what logic needs extraction

### The Complete Refactoring Sequence:

```
┌─────────────────────────────────────────────────────────────┐
│ EXISTING STATE: Feature works but violates architecture    │
│ ✅ Page Test: PASSES                                        │
│ ✅ View: Has all logic inline (services, fetch calls)      │
└─────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────┐
│ PHASE 1: DOMAIN LAYER (Entities & Value Objects)           │
│                                                             │
│ Step 1: Create entity class      │
│ Step 2: Define repository port (interface only)            │
│                                                             │
│ ⚠️  NO TESTS - If entities are still too simple (data containers)   │
│ ✅ Page test: STILL PASSES (no changes to view yet)        │
└─────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────┐
│ PHASE 2: INFRASTRUCTURE LAYER (Repository Adapter)         │
│                                                             │
│ Step 3: RED - Write repository test (mock HTTP client)     │
│ Step 4: GREEN - Implement repository                       │
│ Step 5: REFACTOR - Add error handling, edge cases          │
│                                                             │
│ ✅ Repository tests: PASS (TDD starts here)                │
│ ✅ Page test: STILL PASSES (view not using repo yet)       │
└─────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────┐
│ PHASE 3: APPLICATION LAYER (Use Case)                      │
│                                                             │
│ Step 6: RED - Write use case test (mock repository)        │
│ Step 7: GREEN - Implement use case                         │
│ Step 8: REFACTOR - Add orchestration logic                 │
│                                                             │
│ ✅ Use case tests: PASS                                     │
│ ✅ Page test: STILL PASSES (view not using use case yet)   │
└─────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────┐
│ PHASE 4: APPLICATION LAYER (ViewModel - Optional)          │
│                                                             │
│ Step 9: RED - Write view model test           │
│ Step 10: GREEN - Implement view model                      │
│ Step 11: REFACTOR - Add data transformation logic          │
│                                                             │
│ ✅ ViewModel tests: PASS (if created)                      │
│ ✅ Page test: STILL PASSES                                 │
└─────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────┐
│ PHASE 5: INFRASTRUCTURE LAYER (React Hook)                 │
│                                                             │
│ Step 12: RED - Write hook test (mock repository)           │
│ Step 13: GREEN - Extract logic from view to hook           │
│ Step 14: Update view to use hook                           │
│ Step 15: REFACTOR - Simplify hook                          │
│                                                             │
│ ✅ Hook tests: PASS                                         │
│ ✅ Page test: STILL PASSES ⚠️ (CRITICAL - verify!)         │
└─────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────┐
│ FINAL STATE: Feature refactored to Hexagonal Architecture  │
│ ✅ Page Test: STILL PASSES (no regression)                 │
│ ✅ Unit Tests: PASS (Repository, Use Case, ViewModel, Hook)│
│ ✅ Architecture: Clean separation of concerns               │
│ ⚠️  Domain entities: No tests (YAGNI - too simple)         │
└─────────────────────────────────────────────────────────────┘
```

### When to Test Domain Layer:

**TDD Rule: Test behavior, not data containers.**

#### ✅ WRITE TESTS (TDD) When Domain Entities Have Behavior:

Domain entities or value objects with **methods containing logic** require TDD:

**Examples requiring tests:**

```typescript
// ✅ HAS BEHAVIOR → WRITE TESTS FIRST (TDD)
export class PokemonListItem {
	constructor(
		public readonly id: string,
		public readonly name: string,
		public readonly height: number,
		public readonly imageUrl: string
	) {}

	// ← BEHAVIOR: Conditional logic
	getSizeCategory(): 'small' | 'medium' | 'large' {
		if (this.height < 10) return 'small'
		if (this.height <= 20) return 'medium'
		return 'large'
	}

	// ← BEHAVIOR: Business rule
	isBossTier(): boolean {
		return this.height > 30
	}
}

// Test FIRST (RED-GREEN-REFACTOR)
it('classifies pokemon by size category based on height', () => {
	const small = new PokemonListItem('1', 'pikachu', 4, 'url')
	const medium = new PokemonListItem('2', 'charizard', 17, 'url')
	const large = new PokemonListItem('3', 'onix', 88, 'url')

	expect(small.getSizeCategory()).toBe('small')
	expect(medium.getSizeCategory()).toBe('medium')
	expect(large.getSizeCategory()).toBe('large')
})
```

**When to write domain tests:**

- Methods with conditionals (`if/else`, `switch`)
- Business rules (validation beyond type checking)
- Calculations or transformations
- Derived properties
- Comparisons (`equals()`, `isSameAs()`)

**TDD Workflow:**

1. RED: Write test for entity behavior first
2. GREEN: Implement minimal code to pass test
3. REFACTOR: Clean up while tests stay green

---

#### ❌ SKIP TESTS When Domain Entities Are Simple Data Containers:

**Current state (pokemon-list example):**

```typescript
// ❌ NO BEHAVIOR → NO TESTS (YAGNI)
export class PokemonListItem {
	constructor(
		public readonly id: string,
		public readonly name: string,
		public readonly height: number,
		public readonly imageUrl: string
	) {}
	// No methods, no logic, just data storage
}
```

**Entities without tests:**

- `PokemonListItem` - Plain data container (no methods)
- `PokemonType` - Simple validation only (no behavior methods)
- `PokemonReference` - Plain data container (no methods)
- `PokemonByName` - Plain data container (no methods)

**Why no domain tests:**

- Entities are plain data containers (only constructor + readonly fields)
- No methods beyond constructor
- No business logic to test
- Constructors only assign properties
- Tests would only verify TypeScript's type system
- YAGNI applies: don't test what doesn't exist

**When entities are this simple:**

- Skip domain tests entirely
- Tests START at Repository layer (first place with actual logic: HTTP calls, DTO mapping, error handling)

---

#### 📋 Decision Table: Should I Test This Entity?

| Entity Characteristic              | Has Tests? | Why?                                   |
| ---------------------------------- | ---------- | -------------------------------------- |
| Only constructor + readonly fields | ❌ No      | No behavior to test (YAGNI)            |
| Has validation in constructor      | ❌ No\*    | TypeScript already enforces types      |
| Has methods with conditionals      | ✅ Yes     | Behavior needs verification (TDD)      |
| Has business rule methods          | ✅ Yes     | Logic correctness is critical (TDD)    |
| Has calculations                   | ✅ Yes     | Math needs edge case testing (TDD)     |
| Has derived properties (getters)   | ✅ Yes     | Transformation logic needs tests (TDD) |

\*Exception: Complex validation (e.g., DNI check digit, email format with normalization) DOES need tests.

---

#### 🔄 Evolution Path: From Simple to Rich Entities

Entities can evolve from simple to rich as features grow:

```typescript
// PHASE 1: Simple entity (NO tests)
export class PokemonListItem {
	constructor(
		public readonly id: string,
		public readonly name: string,
		public readonly height: number,
		public readonly imageUrl: string
	) {}
}

// ⬇️ NEW FEATURE REQUEST: "Show size badge on each Pokemon card"

// PHASE 2: Rich entity (NOW needs tests - write FIRST)
export class PokemonListItem {
	constructor(
		public readonly id: string,
		public readonly name: string,
		public readonly height: number,
		public readonly imageUrl: string
	) {}

	// NEW: Added behavior → Write test FIRST (TDD)
	getSizeCategory(): 'small' | 'medium' | 'large' {
		if (this.height < 10) return 'small'
		if (this.height <= 20) return 'medium'
		return 'large'
	}
}

// Test written FIRST (RED), then implementation (GREEN)
it('returns correct size category for small pokemon', () => {
	const pikachu = new PokemonListItem('1', 'pikachu', 4, 'url')
	expect(pikachu.getSizeCategory()).toBe('small')
})
```

**Key Principle:** Start simple (no tests), add behavior with TDD when needed (test first).

---

**Summary:**

- ✅ Domain entities with **behavior** (methods with logic) → Write tests FIRST (TDD)
- ❌ Domain entities as **data containers** (no methods) → Skip tests (YAGNI)
- 🔄 When adding behavior to simple entity → Write test FIRST, then add method (TDD)
- 📍 Tests always START at Repository layer for simple entities (first actual logic layer)

### Critical Rules:

1. **Page test MUST stay green** throughout the entire refactoring
2. **Apply TDD selectively** - Test complex logic, skip simple data containers (YAGNI)
3. **Don't skip tested layers** - Repository, Use Case, ViewModel, and Hook need tests
4. **Start from domain** (innermost) and work outward to infrastructure
5. **Hook is LAST** - only after repository and use case exist

### Lean TDD Checklist: Refactoring to Hexagonal Architecture

Use this checklist for a lean, practical refactoring approach:

#### Phase 1: Domain Layer (No Tests - YAGNI)

- [ ] Create simple entity class (data container only)
- [ ] Define repository port (interface)
- [ ] ⚠️ **Skip tests** - Entities are too simple

#### Phase 2: Infrastructure (Repository) (RED → GREEN → REFACTOR)

- [ ] RED: Write repository test with mocked HTTP client
- [ ] GREEN: Implement repository (map DTOs to entities)
- [ ] REFACTOR: Add error handling, edge cases

#### Phase 3: Application Layer (Use Case) (RED → GREEN → REFACTOR)

- [ ] RED: Write use case test with mocked repository
- [ ] GREEN: Implement use case (orchestrate repository calls)
- [ ] REFACTOR: Add error handling

#### Phase 4: Application Layer (ViewModel - Optional)

- [ ] RED: Write view model test (if needed for data transformation)
- [ ] GREEN: Implement view model
- [ ] REFACTOR: Simplify transformations

#### Phase 5: Infrastructure (Hook) (RED → GREEN → REFACTOR)

- [ ] RED: Write hook test with mocked repository
- [ ] GREEN: Extract logic from view to hook
- [ ] Update view to use hook
- [ ] **VERIFY PAGE TEST STILL PASSES** ⚠️ (critical!)
- [ ] REFACTOR: Simplify hook

#### ✅ Post-Refactoring Verification:

- [ ] Repository tests pass
- [ ] Use case tests pass
- [ ] ViewModel tests pass (if created)
- [ ] Hook tests pass
- [ ] Page integration test STILL passes
- [ ] No regression in user-facing behavior

### Real-World Example: pokemon-list Feature

See `src/features/pokemon-list/` for a complete example of Hexagonal Architecture with selective TDD:

**Domain Layer:**

- ⚠️ **NO TESTS** - Entities are simple data containers (YAGNI)
- `domain/entities/PokemonListItem.ts` - Simple class, no tests
- `domain/value-objects/PokemonType.ts` - Simple validation, no tests

**Infrastructure Layer (Repository):**

- ✅ `infrastructure/http/__tests__/HttpPokemonRepository.test.ts` - Repository tests (HTTP adapter, DTO mapping)

**Application Layer:**

- ✅ `application/use-cases/get-pokemon-list/__tests__/GetPokemonListUseCase.test.ts` - Use case tests (orchestration)
- ✅ `application/view-models/__tests__/PokemonListViewModel.test.ts` - View model tests (data preparation)

**Infrastructure Layer (React):**

- ✅ `infrastructure/react/hooks/__tests__/usePokemonList.test.ts` - Hook tests (React integration)
- ✅ `infrastructure/react/hooks/__tests__/usePokemonList.isLoading.test.ts` - Hook tests (loading states)
- ✅ `infrastructure/react/hooks/__tests__/usePokemonList.isError.test.ts` - Hook tests (error states)

**UI Layer:**

- ✅ `src/pages/Home/__tests__/Home.test.tsx` - Integration tests (user perspective)

**Each file shows the RED-GREEN-REFACTOR cycle applied to that specific layer.**

### Refactoring-Driven Development: Hook Extraction Workflow (Phase 5)

**Important: This section describes ONLY Phase 5 (hook extraction). You must complete Phases 1-4 first.**

**Critical: Hooks are extracted AFTER satisfying user stories AND after creating domain/repository/use-case layers.**

We follow a **refactoring-driven approach** where logic is first implemented in views to satisfy user requirements, then extracted layer-by-layer (domain → repository → use case → hook).

**The Hook Extraction Workflow (Assumes Phases 1-4 Complete):**

```
Prerequisites: Entity exists, Repository exists, Use Case exists
↓
Hook Test (RED) → Extract to Hook (GREEN) → View uses Hook → Refactor
```

**Step-by-Step Process:**

```
Prerequisites (Already Complete):
✅ Domain entities exist with tests
✅ Repository exists with tests
✅ Use case exists with tests
✅ Page test passes with logic in view

1. RED: Write hook unit test for extraction
   └─> Test fails because hook doesn't exist yet
   └─> Test describes the hook API and behavior
   └─> Test uses mocked repository (from Phase 2)

2. GREEN: Extract logic from view into hook
   └─> Hook test passes
   └─> Hook uses repository and use case (dependency injection)

3. Update view to use hook
   └─> Page test STAYS GREEN (no regression)
   └─> Logic now reusable and testable in isolation

4. REFACTOR: Simplify hook and view
   └─> All tests stay green
```

**Key Principle:** The page test must NEVER go RED during hook extraction. If it does, you've broken the feature.

**Complete Example: Extracting usePokemonList Hook (Phase 5 Only)**

**Prerequisites (Phases 1-4 Already Complete):**

```typescript
// ✅ Phase 1: Entity exists
class PokemonListItem {
	constructor(
		public id: string,
		public name: string,
		public height: number
	) {}
}

// ✅ Phase 2: Repository exists
interface PokemonRepository {
	findAllByType(type: PokemonType): Promise<PokemonListItem[]>
}

// ✅ Phase 3: Use case exists
class GetPokemonListUseCase {
	constructor(private repository: PokemonRepository) {}
	async execute(type: string): Promise<PokemonListItem[]> {
		/* ... */
	}
}

// ✅ Page test passes with logic in view
```

**Example: Extracting usePokemonList Hook**

**Step 1: RED - Write page-level test (user story)**

```typescript
// src/pages/Home/__tests__/Home.test.tsx

it("displays pokemon list when user selects a type", async () => {
  render(<Home />);

  const typeSelector = screen.getByRole('combobox', { name: /type/i });
  await userEvent.selectOptions(typeSelector, 'grass');

  // ❌ FAILS - feature doesn't exist yet
  await waitFor(() => {
    expect(screen.getByText('Bulbasaur')).toBeInTheDocument();
    expect(screen.getByText('Ivysaur')).toBeInTheDocument();
  });
});
```

**Step 2: GREEN - Implement in view directly with inline logic**

```typescript
// src/pages/Home/Home.tsx

export function Home() {
  const [selectedType, setSelectedType] = useState('grass');
  const [pokemonList, setPokemonList] = useState([]);
  const [isLoading, setIsLoading] = useState(false);

  // ✅ Logic implemented directly in component (works but violates architecture)

  useEffect(() => {
    const fetchPokemon = async () => {
      setIsLoading(true);
      const repository = new HttpPokemonRepository(httpClient);
      const pokemonsByType = await repository.findAllByType(new PokemonType(selectedType));

      const details = await Promise.all(
        pokemonsByType.map(p => repository.findDetailsByName(p.name))
      );

      setPokemonList(details.map((d, i) =>
        new PokemonListItem(i, d.name, d.height, d.imageUrl)
      ));
      setIsLoading(false);
    };

    if (selectedType) fetchPokemon();
  }, [selectedType]);

  return (
    <div>
      <select value={selectedType} onChange={e => setSelectedType(e.target.value)}>
        <option value="grass">Grass</option>
      </select>
      {isLoading ? <p>Loading...</p> : pokemonList.map(p => <div>{p.name}</div>)}
    </div>
  );
}


// ✅ Page test now PASSES - feature works for users
```

**Step 3: RED - Write hook unit test**

```typescript
// src/features/pokemon-list/infrastructure/react/hooks/__tests__/usePokemonList.test.ts

it('loads pokemon list for selected type', async () => {
	const mockRepository = createMockPokemonRepository()

	// ❌ FAILS - hook doesn't exist yet
	const { result } = renderHook(() => usePokemonList('grass', mockRepository))

	await waitFor(() => expect(result.current.isLoading).toBe(false))
	expect(result.current.pokemonList.length).toBe(2)
	expect(result.current.pokemonList[0].name).toBe('bulbasaur')
})
```

**Step 4: GREEN - Extract logic to hook**

```typescript
// src/features/pokemon-list/infrastructure/react/hooks/usePokemonList.ts

export function usePokemonList(selectedType: string, repository: PokemonRepository) {
	const [pokemonList, setPokemonList] = useState<PokemonListItem[]>([])
	const [isLoading, setIsLoading] = useState(false)

	useEffect(() => {
		const fetchPokemon = async () => {
			setIsLoading(true)
			const pokemonsByType = await repository.findAllByType(new PokemonType(selectedType))

			const details = await Promise.all(pokemonsByType.map((p) => repository.findDetailsByName(p.name)))

			setPokemonList(details.map((d, i) => new PokemonListItem(i, d.name, d.height, d.imageUrl)))
			setIsLoading(false)
		}

		if (selectedType) fetchPokemon()
	}, [selectedType, repository])

	return { pokemonList, isLoading }
}

// ✅ Hook test now PASSES
```

**Step 5: Refactor view to use hook**

```typescript
// src/pages/Home/Home.tsx

export function Home() {
  const [selectedType, setSelectedType] = useState('grass');
  const repository = useMemo(() => new HttpPokemonRepository(httpClient), []);

  // Use extracted hook
  const { pokemonList, isLoading } = usePokemonList(selectedType, repository);

  return (
    <div>
      <select value={selectedType} onChange={e => setSelectedType(e.target.value)}>
        <option value="grass">Grass</option>
      </select>
      {isLoading ? <p>Loading...</p> : pokemonList.map(p => <div>{p.name}</div>)}
    </div>
  );
}

// ✅ Page test STILL PASSES (no regression)
// ✅ Hook test PASSES (logic isolated)
// ✅ Logic now reusable across components
```

**Benefits of This Approach:**

1. **User-Story First**: Page test ensures we're building the right feature
2. **Fast Feedback**: Get feature working quickly in view
3. **Safe Refactoring**: Hook extraction doesn't break existing functionality
4. **Both Layers Pass**: Integration + unit tests both green after extraction
5. **Reusability**: Hook can now be used in other components
6. **Testability**: Complex logic testable in isolation via hook tests

**When NOT to Extract a Hook:**

- Logic is too simple (< 10 lines, no conditionals)
- Logic is used in only one place and won't be reused
- Logic is tightly coupled to specific component UI state

**When TO Extract a Hook:**

- Logic is complex (filtering, sorting, transformations)
- Logic will be reused across multiple components
- Logic involves async operations with loading/error states
- Logic needs isolated unit testing for TDD

### Testing Patterns by Layer

**Domain Layer** - Test behavior only (if it exists):

- ✅ **IF entity has behavior**: Test methods with logic directly (no mocks, no framework)
- ❌ **IF entity is simple data container**: Skip tests (YAGNI)
- Tests run instantly (pure functions)
- Example (when entity HAS behavior): `expect(entity.getSizeCategory()).toBe("large")`
- **Current project**: Domain entities are simple containers → No domain tests

**Application Layer (Use Cases)** - Mock port interfaces:

- Inject mock repository implementations
- Test orchestration and business logic
- Mock only the ports defined in domain
- Example: Mock repository's `findAll()` method, test use case coordinates calls correctly

**Application Layer (ViewModels)** - Mock repository, test preparation:

- Inject mock repository
- Test input validation and data transformation
- Test coordination of multiple use cases
- Example: Mock repository, test ViewModel validates inputs before calling use cases

**Infrastructure Layer (Adapters)** - Mock external dependencies:

- HTTP: Mock `fetch` or HTTP client responses
- Browser APIs: Mock `window.scrollY`, `window.resize`, etc.
- Storage: Mock localStorage, sessionStorage
- Example: `global.fetch = vi.fn().mockResolvedValue({ json: async () => mockData })`

**React Hooks (Thin Adapters)** - Use React Testing Library:

- Test hook with mocked repository
- Use `renderHook` from React Testing Library
- Verify hook exposes correct state and callbacks
- Example: `renderHook(() => useFeature(mockRepository))`
- **When to write**: After extracting logic from view (refactoring-driven)
- **Purpose**: Enable TDD for complex logic, aid debugging when page tests fail

**Pages (UI Components)** - Integration tests from user perspective:

- Mock HTTP responses in `setupTests.ts`
- Test page composition of multiple hooks
- Verify user interactions trigger correct behavior
- Example: User selects type → list updates → items visible
- **When to write**: FIRST (before implementing feature)
- **Purpose**: Define user acceptance criteria, ensure feature works end-to-end

### When to Write Hook Unit Tests (Decision Guide)

**Philosophy:** Hook tests are **not mandatory**—they serve specific purposes. Write them strategically.

#### ✅ WRITE Hook Unit Tests When:

**1. Complex Business Logic**

- Filtering algorithms with multiple conditions
- Sorting logic with edge cases
- Data transformations (mapping, reducing, aggregating)
- Calculations or computations
- State machines with multiple transitions

**Example:**

```typescript
// ✅ Complex filtering - WRITE hook unit test
export function usePokemonList(type, repository, options) {
  const filtered = pokemonList.filter(pokemon => {
    const matchesSearch = !options?.searchTerm ||
      pokemon.name.toLowerCase().includes(options.searchTerm.toLowerCase());

    const matchesHeight = !options?.minHeight ||
      pokemon.height >= options.minHeight;

    const matchesType = !options?.excludeTypes?.includes(pokemon.primaryType);

    return matchesSearch && matchesHeight && matchesType;
  });

  return { pokemonList: filtered, ... };
}
```

**Why:** Multiple conditions are easier to test in isolation than through UI.

---

**2. Async State Management**

- Loading states with race conditions
- Error recovery and retry logic
- Debouncing/throttling
- Cancellation of pending requests
- Optimistic updates with rollback

**Example:**

```typescript
// ✅ Complex async handling - WRITE hook unit test
export function usePokemonList(type, repository) {
	const [retryCount, setRetryCount] = useState(0)

	useEffect(() => {
		let cancelled = false

		const fetchWithRetry = async () => {
			try {
				const data = await repository.findAllByType(type)
				if (!cancelled) setPokemonList(data)
			} catch (err) {
				if (!cancelled && retryCount < 3) {
					setRetryCount((prev) => prev + 1)
					setTimeout(fetchWithRetry, 1000 * retryCount)
				} else {
					setError(err)
				}
			}
		}

		fetchWithRetry()
		return () => {
			cancelled = true
		}
	}, [type, retryCount])
}
```

**Why:** Testing retry logic, cancellation, and race conditions is difficult through UI.

---

**3. Performance-Critical Code**

- Large datasets (1000+ items)
- Virtual scrolling calculations
- Memoization strategies
- Optimization algorithms

**Example:**

```typescript
// ✅ Performance-critical - WRITE hook unit test
export function useVirtualGridList({ items, itemHeight, containerHeight }) {
	const calculateVisibleItems = useCallback(() => {
		const startIndex = Math.floor(scrollTop / itemHeight)
		const endIndex = Math.ceil((scrollTop + containerHeight) / itemHeight)
		return items.slice(startIndex, endIndex)
	}, [items, itemHeight, containerHeight, scrollTop])

	return { visibleItems: calculateVisibleItems() }
}
```

**Why:** Need to verify calculations work with 10k+ items without rendering DOM.

---

**4. Edge Cases Hard to Reproduce via UI**

- Empty states
- Null/undefined handling
- Rapid state changes
- Concurrent operations
- Boundary conditions

**Example:**

```typescript
// ✅ Edge case handling - WRITE hook unit test
it('handles repository returning null gracefully', async () => {
	const mockRepository = {
		findAllByType: vi.fn().mockResolvedValue(null)
	}

	const { result } = renderHook(() => usePokemonList('grass', mockRepository))

	await waitFor(() => expect(result.current.isLoading).toBe(false))
	expect(result.current.pokemonList).toEqual([])
	expect(result.current.error).toBeNull()
})
```

**Why:** Setting up UI to trigger null response is complex; hook test is simpler.

---

**5. Refactoring-Driven Hook Extraction**

- You implemented logic in view first
- Now extracting to hook for reusability
- Need isolated tests to verify extraction didn't break logic

**Example Workflow:**

```
1. Page test passes with logic in view
2. Write hook unit test (defines extracted behavior)
3. Extract logic to hook
4. Hook test passes + page test stays green
```

**Why:** Hook test ensures extraction is correct; page test prevents regressions.

---

#### ❌ SKIP Hook Unit Tests When:

**1. Simple Pass-Through Hook**

```typescript
// ❌ NO unit test needed - too simple
export function useRepository() {
  return useMemo(() => new HttpPokemonRepository(httpClient), []);
}

// ✅ Only integration test
it("loads pokemon from API", async () => {
  render(<Home />);
  await waitFor(() => expect(screen.getByText('Bulbasaur')).toBeInTheDocument());
});
```

**Why:** No logic to test; integration test covers functionality.

---

**2. Hook with No Conditionals**

```typescript
// ❌ NO unit test needed - no branching logic
export function usePokemonType(initialType) {
  const [selectedType, setSelectedType] = useState(initialType);
  return { selectedType, setSelectedType };
}

// ✅ Only integration test
it("updates list when user changes type", async () => {
  render(<Home />);
  await userEvent.selectOptions(screen.getByRole('combobox'), 'fire');
  expect(screen.getByText('Charmander')).toBeInTheDocument();
});
```

**Why:** Trivial state management; integration test is sufficient.

---

**3. Already Fully Covered by Integration Tests**

```typescript
// ❌ Skip if integration tests verify all paths
export function usePokemonList(type, repository) {
	const [list, setList] = useState([])

	useEffect(() => {
		repository.findAllByType(type).then(setList)
	}, [type])

	return { pokemonList: list }
}

// ✅ Integration tests already cover:
// - Initial load
// - Type changes
// - Error handling
// Therefore: No hook unit test needed
```

**Why:** No additional value from unit test if integration tests cover all scenarios.

---

**4. Trivial Hook (< 10 Lines, No Logic)**

```typescript
// ❌ Too trivial for unit test
export function useDebounce(value, delay) {
	const [debouncedValue, setDebouncedValue] = useState(value)

	useEffect(() => {
		const timer = setTimeout(() => setDebouncedValue(value), delay)
		return () => clearTimeout(timer)
	}, [value, delay])

	return debouncedValue
}
```

**Why:** Standard React pattern; integration test verifies it works in context.

---

### Debugging Workflow: When Integration Tests Fail

**Step-by-Step Isolation:**

```
1. Integration test fails at page level
   └─> "updates pokemon list when user selects fire type" ❌

2. Check if corresponding hook unit test exists
   └─> "updates list when selectedType changes"

3a. Hook test EXISTS and PASSES ✅
    └─> Bug is in component layer (not hook logic)
    └─> Check: Is component passing correct props to hook?
    └─> Check: Is component rendering hook data correctly?
    └─> Check: Are event handlers wired correctly?

3b. Hook test EXISTS and FAILS ❌
    └─> Bug is in hook logic
    └─> Use hook test to debug in isolation (faster)
    └─> Fix: useEffect dependency array missing selectedType?
    └─> Fix: Repository not being called with new type?
    └─> Verify hook test passes → then verify page test passes

3c. Hook test DOESN'T EXIST
    └─> Write hook unit test now to isolate the issue
    └─> If hook test passes → bug in component
    └─> If hook test fails → bug in hook
    └─> Keep the hook test for future debugging
```

**Example Debugging Session:**

```typescript
// SCENARIO: Integration test fails
// Home.pokemon-type-updates.test.tsx
it("updates list when user selects fire type", async () => {
  render(<Home />);
  await userEvent.selectOptions(typeSelector, 'fire');
  // ❌ Expected "Charmander" but got "Bulbasaur" (list didn't update)
  expect(screen.getByText('Charmander')).toBeInTheDocument();
});

// STEP 1: Run corresponding hook test
// usePokemonList.test.ts
it("updates pokemon list when selectedType changes", async () => {
  const { result, rerender } = renderHook(
    ({ selectedType }) => usePokemonList(selectedType, mockRepository),
    { initialProps: { selectedType: "grass" } }
  );

  await waitFor(() => expect(result.current.pokemonList.length).toBe(2));

  rerender({ selectedType: "fire" });

  await waitFor(() => {
    expect(result.current.pokemonList[0].name).toBe("charmander"); // ❓
  });
});

// RESULT A: Hook test PASSES ✅
// → Hook logic works correctly
// → Bug must be in <Home /> component
// → Check: Is <Home /> passing selectedType to hook?
// → Found: <Home /> has stale selectedType in closure!
//   Fix: Add selectedType to useEffect dependencies

// RESULT B: Hook test FAILS ❌
// → Hook logic is broken
// → Debug hook in isolation (no component complexity)
// → Found: useEffect missing selectedType in dependency array!
//   Fix: Add selectedType to useEffect([selectedType, repository])
// → Hook test now passes → Page test now passes
```

### Test Configuration

Vitest uses `jsdom` environment with auto-discovered setup files:

- Automatically loads all `setupTests.ts` files via glob pattern
- Global test utilities available (`describe`, `it`, `expect`, `vi`)
