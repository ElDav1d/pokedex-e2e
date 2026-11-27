# Testing

The testing strategy (two layers, organization, mocks, pyramid, blackbox principle) and the test writing style guide.

Indexed from `AGENTS.md`. Moved verbatim from the former `CLAUDE.md` (2026-11-26); only references to that file were updated.

## Testing Strategy

### Two-Layer Testing Philosophy

We employ a **dual-layer testing approach** that balances fast development feedback with high user-facing confidence:

```
┌─────────────────────────────────────────────────────────┐
│  LAYER 1: Integration Tests (Primary Confidence)       │
│  Purpose: Verify user-facing behavior                  │
│  Location: src/pages/{Page}/__tests__/                 │
│  Tools: render(), screen, userEvent                    │
│  Focus: "Does the feature work for users?"             │
└─────────────────────────────────────────────────────────┘
                           ↓
              Detects: "Feature is broken"
                           ↓
┌─────────────────────────────────────────────────────────┐
│  LAYER 2: Unit Tests (Development & Debugging Aid)     │
│  Purpose: TDD development + bug isolation              │
│  Location: Feature/domain/application/infrastructure   │
│  Tools: Direct function calls, renderHook()            │
│  Focus: "Which specific logic broke?"                  │
└─────────────────────────────────────────────────────────┘
```

**Why Two Layers?**

**Integration tests alone** provide confidence but:

- ❌ Slow feedback during TDD development
- ❌ Harder to isolate bugs (component vs hook vs repository)
- ❌ Difficult to test edge cases requiring complex UI setup

**Unit tests** complement integration tests by:

- ✅ Enabling fast TDD red-green-refactor cycles
- ✅ Pinpointing exact failure location (hook logic vs component)
- ✅ Testing edge cases without complex UI interactions
- ✅ Verifying performance characteristics (large datasets)

**Both layers together** provide:

- ✅ Fast development (unit tests)
- ✅ High confidence (integration tests)
- ✅ Efficient debugging (layered isolation)

### Test Organization

Tests are co-located with source code in `__tests__/` directories.

### Mock Organization and Scoping

**Rule: Mocks are scoped at feature or page level, never scattered across individual test files.**

Feature-level mocks must be consolidated in a single `__tests__/mocks.ts` file at the feature root. Page-level mocks are scoped to `pages/{page}/__tests__/mocks.ts` for UI-specific test data.

**Benefits:**

1. **Single Source of Truth**: All domain entity mocks for a feature in one place
2. **Consistency**: Tests use the same mock instances, preventing divergence
3. **Maintainability**: Update mock data in one location
4. **Discoverability**: New contributors know where to find/add mocks
5. **Reusability**: Easy to share mocks across multiple test files in the feature

**Directory Structure:**

```
feature/
├── __tests__/
│   ├── mocks.ts                    ← Feature-level mocks (all domain entities for this feature)
├── domain/
│   └── entities/
├── application/
│   ├── use-cases/
│   │   └── use-case-name/
│   │       ├── UseCase.ts
│   │       └── __tests__/
│   │           └── UseCase.test.ts  ← Imports mocks from feature-level
│   └── hooks/
│       └── __tests__/
│           └── hook.test.ts         ← Imports mocks from feature-level
└── infrastructure/

pages/
├── Page/
│   └── __tests__/
│       ├── Page.test.tsx
│       ├── setupTests.ts           ← Page-level fetch mocks
│       └── mocks.ts                ← Page-level UI test data
```

**Feature-Level Mocks** (`src/features/{feature}/__tests__/mocks.ts`):

Use when testing domain entities, use cases, and hooks within a feature. Export named, descriptive mock instances of domain entities:

```typescript
// Pattern: export const mock{EntityType}{Variant} = new Entity(...)
export const mockEntityItemA = new Entity(/* constructor args */)
export const mockEntityItemB = new Entity(/* different constructor args */)

export const mockValueObjectA = new ValueObject(/* args */)
export const mockValueObjectB = new ValueObject(/* different args */)
```

Then import in any test file within the feature. The benefit is all tests within the feature share the same mock instances, preventing divergence.

**Page-Level Mocks** (`src/pages/{page}/__tests__/mocks.ts`):

Use for HTTP response mocks and UI-specific test data. Export raw API response shapes (DTOs):

```typescript
// Pattern: export const {operation}{variant}Mock = { /* raw API response */ }
export const apiResponseMock = {
	id: '123',
	name: 'item'
	// ... other API fields
}
```

Setup fetch mocks in the page's `setupTests.ts`:

```typescript
// Pattern: Mock fetch to return your HTTP response mocks
import { apiResponseMock } from './mocks'

beforeEach(() => {
	global.fetch = vi.fn((url: string) => {
		if (url.includes('/api/endpoint')) {
			return Promise.resolve({
				ok: true,
				json: async () => apiResponseMock
			})
		}
		// ... handle other endpoints
	})
})
```

**Important:** When adding new tests, always check if a mock already exists in the appropriate `__tests__/mocks.ts` before creating new ones. Keep mocks centralized in one place per layer to maintain consistency.

### Testing Pyramid

**Test Structure (TDD Foundation + Integration Safeguard):**

```
┌────────────────────────────────────────┐
│   UNIT TESTS (Foundation of TDD)       │
│   ────────────────────────────────────│
│   - Domain Layer (pure logic)          │
│   - Application Layer (use cases, VMs) │
│   - Infrastructure (adapters, calcs)   │
│                                        │
│   No framework dependencies            │
│   Test in isolation with mocks         │
│   Fast execution                       │
│   100% code coverage target            │
└────────────────────────────────────────┘
              ↑
              │
┌────────────────────────────────────────┐
│   INTEGRATION TESTS (Outside-In)       │
│   ────────────────────────────────────│
│   - Pages (React components)           │
│   - Mocked HTTP/External APIs          │
│                                        │
│   Integration safeguard on UI layer    │
│   Tests from user perspective          │
│   Ensures feature pieces work together │
│   No E2E tools (Cypress, Selenium)     │
└────────────────────────────────────────┘

**Why No E2E Tests:**
- UI integration tests from pages provide sufficient safeguard
- TDD approach with unit tests catches logic errors early
- Pages tests verify component composition works correctly
- External E2E tools add complexity without proportional value
```

### Testing Constraint: Blackbox Principle

**Do NOT test blackboxes, browser APIs, or third-party libraries.**

We only test **our implementation decisions** and **our project code**. Never test:

- ❌ Browser APIs (localStorage, sessionStorage, fetch, etc.)
- ❌ Third-party libraries (Redux, React Router, Tailwind, etc.)
- ❌ Framework internals (Redux dispatch, state updates, reducers)
- ❌ Library behavior

**Instead, mock them completely:**

- ✅ Mock browser APIs: `vi.spyOn(Storage.prototype, 'setItem')`
- ✅ Mock Redux internals: mock `store`, `next`, `action`
- ✅ Test only that we call them with correct parameters
- ✅ Test that we handle errors they might throw
- ✅ Test our code's logic, not their code's logic

**Example (Wrong):**

```typescript
// ❌ This tests localStorage's JSON behavior, not our code
localStorage.setItem('key', JSON.stringify(data))
const loaded = JSON.parse(localStorage.getItem('key'))
expect(loaded).toEqual(data) // Tests JSON + localStorage
```

**Example (Correct):**

```typescript
// ✅ This tests only our code's behavior
const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {})
myFunction()
expect(setItemSpy).toHaveBeenCalledWith('key', JSON.stringify(data)) // Tests our code
```

**TDD Workflow:**

1. Write unit test first (Red phase)
2. Implement minimal code to pass test (Green phase)
3. Refactor while tests remain green (Refactor phase)
4. Repeat for all layers
5. Integration tests from pages verify composition

## Test Writing Style Guide

### General Rules

1. **Descriptive Test Names**

   - Use `it()` with clear, descriptive names
   - Names should describe what behavior is being tested, not implementation
   - ✅ `it("returns empty array when selectedType is empty")`
   - ❌ `it("should work with empty string")`

2. **One Behavior Per Test**

   - Each test should verify a single behavior
   - If testing multiple properties, they should all relate to one behavior
   - Avoid testing multiple independent behaviors in one test

3. **AAA Pattern (Arrange, Act, Assert)**

   - Organize tests into three logical sections
   - Example:

   ```typescript
   it("updates pokemon list when selectedType changes", async () => {
     const newMockPokemonsByType = [...];
     const mockRepository = { ... };

     const { result, rerender } = renderHook(() => usePokemonList(selectedType, mockRepository));
     rerender({ selectedType: "fire" });

     await waitFor(() => {
       expect(result.current.pokemonList.length).toBe(1);
     });
   });
   ```

4. **Clear Comments for Complex Steps**

   - Add inline comments to explain non-obvious test logic
   - Comments should clarify "why" not "what"
   - ✅ `// Wait for the pokemon list to appear after clicking`
   - ❌ `// wait`

5. **Semantic DOM Queries**

   - Prefer `getByRole()`, `findByRole()` over `getByTestId()` or `getByText()`
   - Use `within()` to scope queries to relevant DOM elements
   - Use case-insensitive regex matching: `/fire/i`

   ```typescript
   const fireButton = within(selectTypeList).findByRole('button', {
   	name: /fire/i
   })
   ```

6. **Explicit Mock Setup**

   - Mock setup should clearly show the contract
   - Use `vi.fn()` with `.mockResolvedValue()` or `.mockRejectedValue()`
   - Order mock setup logically (often: arrange inputs → setup mocks → create object)

   ```typescript
   const mockRepository: PokemonRepository = {
   	findAllByType: vi.fn().mockResolvedValue(testData.mockPokemonsByType),
   	findDetailsByName: vi.fn().mockResolvedValue(testData.mockPokemonsByName[0])
   }
   ```

7. **Setup and Teardown with beforeEach/afterEach**

   - Use `beforeEach()` to setup test state that applies to all tests in a file
   - Use `afterEach()` to cleanup (mocks, window properties, etc.)
   - Common patterns:
     - Mock global fetch
     - Mock window properties (scrollY, innerWidth, etc.)
     - Setup test data structures

   ```typescript
   beforeEach(() => {
   	Object.defineProperty(window, 'scrollY', {
   		writable: true,
   		configurable: true,
   		value: 0
   	})
   })

   afterEach(() => {
   	vi.resetAllMocks()
   })
   ```

8. **Async/Await Patterns**

   - Use `async/await` for async tests
   - Wrap async assertions in `waitFor()` for React updates
   - Use `act()` when directly testing hook behavior changes

   ```typescript
   it('async test example', async () => {
   	const { result } = renderHook(() => usePokemonList('grass', mockRepo))

   	await waitFor(() => {
   		expect(result.current.pokemonList.length).toBe(3)
   	})
   })
   ```

9. **Test Data and Mocks Location**

   - Store shared test data in `setupTests.ts` or `mocks.ts` co-located in `__tests__/`
   - Name mock data descriptively: `mockRepository`, `charmanderMock`, `testData`
   - Keep mocks close to where they're used

10. **Assertions Style**

    - Use `.toEqual()` for object/array comparisons
    - Use `.toBe()` for primitive values
    - Use `.toBeInTheDocument()` for DOM assertions
    - Be specific about expected values when possible

    ```typescript
    expect(result.current.pokemonList).toEqual([]) // array
    expect(pokemon.height).toBe(6) // primitive
    expect(heading).toBeInTheDocument() // DOM
    ```

11. **Flat Test Structure Without `describe()` Blocks**

    - Write all tests at the top level using only `it()` statements
    - **Never use `describe()` blocks** for grouping tests
    - When a test file grows too large, split it into multiple files with descriptive names
    - Use file names to communicate test grouping, not `describe()` blocks
    - For UI layer: apply outside-in user-centered behavior driven strategy from pages' views

    ✅ **GOOD - Flat structure with descriptive file name:**

    ```typescript
    // pokemon-list-sorting.test.ts
    it('sorts pokemon by height in ascending order when sort is enabled', () => {
    	// test code
    })

    it('returns original order when sort is disabled', () => {
    	// test code
    })

    it('handles empty list when sorting', () => {
    	// test code
    })
    ```

    ❌ **BAD - Using describe() blocks:**

    ```typescript
    // pokemon-list.test.ts
    describe('sorting behavior', () => {
    	// ❌ Don't use describe()
    	it('sorts by height ascending', () => {})
    	it('returns original order', () => {})
    })

    describe('error handling', () => {
    	// ❌ Don't use describe()
    	it('handles empty list', () => {})
    })
    ```

    **When to split files:**

    - Original file: `pokemon-list.test.ts` becomes too large (20+ tests)
    - Split into:
      - `pokemon-list-sorting.test.ts`
      - `pokemon-list-error-handling.test.ts`
      - `pokemon-list-loading-states.test.ts`

    **Benefits:**

    - File structure becomes the test organization system
    - Better IDE navigation (jump to specific test file)
    - Easier to find tests by file name search
    - Clearer test scope from file names
    - Simpler test runner output (no nested hierarchies)

12. **Mock Spy and Restoration**

    - Use `vi.spyOn()` for selective mocking
    - Always restore spies after test: `.mockRestore()`

    ```typescript
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    // ... test code ...
    consoleSpy.mockRestore()
    ```

13. **No Domain Constants in Tests**

    - **NEVER import domain constants** (url constants, config, etc.) in test files
    - Use **hardcoded strings** for expected values instead
    - Tests must be independent of implementation details
    - This prevents coupling tests to constants and catches regressions

    ❌ **BAD - Coupled to domain constants:**

    ```typescript
    import { url } from '../../../../lib/constants'

    expect(global.fetch).toHaveBeenCalledWith(`${url.BASE}${url.POKEMON}pikachu`)
    ```

    ✅ **GOOD - Explicit hardcoded values:**

    ```typescript
    expect(globalThis.fetch).toHaveBeenCalledWith('https://pokeapi.co/api/v2/pokemon/pikachu')
    ```

    **Applies to:**

    - Mock data files (`mocks.ts`)
    - Test files (`*.test.ts`, `*.test.tsx`)
    - Setup files (`setupTests.ts`)

    **Benefits:**

    - Tests are more readable (expected values are explicit)
    - Tests are independent from domain layer changes
    - Better regression detection (if URLs change, test assertions catch it)
    - No hidden dependencies on constants

14. **User-Oriented Helpers Pattern (userEvent Only)**

    **⚠️ CRITICAL RULE: Only `userEvent` actions can be helpers. Nothing else.**

    - Extract **ONLY user interactions** (`userEvent` methods) into named helper functions
    - Helpers encapsulate the complete user action (setup → find element → interact)
    - Apply to all user interactions, whether repeated or not (purpose is legibility, not DRY)
    - Name helpers from the user's perspective (what action, not implementation)
    - Store helpers in co-located `helpers.ts` file in `__tests__/` directory

    **Scope:**

    - ✅ Extract: `await user.click()`, `await user.type()`, `await user.hover()`, etc.
    - ❌ **NEVER extract**: DOM queries, `waitFor()`, `findByRole()`, `getByRole()`, `within()`, assertions
    - ✅ Combine element queries with userEvent actions inside the helper

    **What NOT to Extract (Keep in Tests):**

    ```typescript
    // ❌ DON'T extract DOM queries
    export const getTypeSection = () => screen.getByRole("main");

    // ❌ DON'T extract waitFor
    export const waitForList = () => waitFor(() => { ... });

    // ❌ DON'T extract assertions
    export const checkItemExists = (name) => expect(screen.getByText(name)).toBeInTheDocument();

    // ❌ DON'T extract element finding
    export const findButton = () => screen.findByRole("button");
    ```

    **Benefits:**

    - **Improved test legibility**: Tests read like user stories, not implementation details
    - Separates user actions from test setup and assertions
    - Easier to refactor UI interactions without changing test assertions
    - Clear separation of concerns: helpers = what user does, tests = setup + expectations

    ✅ **GOOD - User action helper:**

    ```typescript
    // helpers.ts
    export const clickButtonFireType = async () => {
      const user = userEvent.setup();
      const buttonFireType = await screen.findByRole("button", {
        name: /fire/i,
      });
      await user.click(buttonFireType);
    };

    // test.tsx
    it("renders fire type pokemons when user clicks fire button", async () => {
      render(<Home />);

      await clickButtonFireType();

      await waitFor(() => {
        expect(screen.getByText(/charmander/i)).toBeInTheDocument();
      });
    });
    ```

    ❌ **BAD - Test polluted with userEvent details:**

    ```typescript
    it("renders fire type pokemons when user clicks fire button", async () => {
      const user = userEvent.setup();
      render(<Home />);

      const buttonFireType = await screen.findByRole("button", {
        name: /fire/i,
      });
      await user.click(buttonFireType);

      await waitFor(() => {
        expect(screen.getByText(/charmander/i)).toBeInTheDocument();
      });
    });
    ```

    ❌ **BAD - Over-extracted (too granular):**

    ```typescript
    // Don't separate DOM queries from userEvent
    export const findFireButton = async () => {
    	return await screen.findByRole('button', { name: /fire/i })
    }
    export const clickFireButton = async () => {
    	const user = userEvent.setup()
    	const button = await findFireButton()
    	await user.click(button)
    }
    // Better to combine into one cohesive user action helper
    ```
