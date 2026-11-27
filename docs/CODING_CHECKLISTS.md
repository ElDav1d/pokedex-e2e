# Coding checklists and principles

The pre-flight checklists to go through before writing code, the YAGNI principle and the development guidelines (shared UI, new features, testing new code).

Indexed from `AGENTS.md`. Moved verbatim from the former `CLAUDE.md` (2026-11-26); only references to that file were updated.

## Pre-Flight Checklists

Use these checklists BEFORE implementing code to ensure compliance with project constraints.

### Before Writing ANY Code (MANDATORY)

**⚠️ STOP AND READ `AGENTS.md` AND THE GUIDES IT POINTS TO FIRST ⚠️**

Before touching ANY file, complete this checklist:

- [ ] I have read `AGENTS.md` and the guides it points to for this task
- [ ] I understand which architectural layer I'm working in (Domain/Application/Infrastructure/UI)
- [ ] I know what testing patterns apply to this layer
- [ ] I have identified which constraints apply to my changes
- [ ] I can explain why my approach follows the guidelines

**If you answered NO to any of these, STOP and read `AGENTS.md` and the relevant guides first.**

### Before Creating Test Helpers

**Helper Scope Verification:**

- [ ] Does this helper use `userEvent` methods (`click`, `type`, `hover`)? If NO → Don't create it
- [ ] Does this helper simulate a user action? If NO → Don't create it
- [ ] Am I extracting DOM queries, `waitFor()`, or assertions? If YES → Don't create it
- [ ] Does this helper combine element finding + user interaction? If NO → It's not a valid helper

**Valid Helper Pattern:**

```typescript
// ✅ VALID: userEvent action
export const clickTypeButton = async (typeName: string) => {
  const user = userEvent.setup();
  const button = await screen.findByRole("button", { name: new RegExp(typeName, "i") });
  await user.click(button);
};

// ❌ INVALID: DOM query without userEvent
export const getTypeSection = () => {
  return screen.getByRole("main");
};

// ❌ INVALID: waitFor wrapper
export const waitForList = () => {
  return waitFor(() => { ... });
};
```

**Remember:** Only `userEvent` actions belong in helpers. Everything else stays in the test.

### Before Implementing Shared Infrastructure (`/src/infrastructure/`)

**Feature Agnosticism Check:**

- [ ] Does my code import from `/src/features/`? If YES → Refactor to accept configuration instead
- [ ] Does my code reference specific slice names (e.g., `listPreferences`)? If YES → Use generic string parameters
- [ ] Does my code assume feature implementation details? If YES → Move to feature layer
- [ ] Can this code work with ANY feature configuration? If NO → It's not truly shared

**Example Red Flag:**

```typescript
// ❌ BAD: Hard-coded feature knowledge
if (action.type.startsWith('listPreferences/')) {
}

// ✅ GOOD: Configurable
if (config.slicesToPersist.some((slice) => action.type.startsWith(`${slice}/`))) {
}
```

### Before Writing Tests

**Test Agnosticism Check:**

- [ ] Do my tests reference specific feature names? If YES → Use generic test data
- [ ] Are test values hard-coded feature properties (e.g., `sortByHeight`)? If YES → Use generic names
- [ ] Do tests prove the code works with ANY input, not just current features? If NO → Refactor tests
- [ ] Are tests for shared infrastructure fully feature-agnostic? If NO → Fix immediately

**Example Red Flag:**

```typescript
// ❌ BAD: Feature-specific test data
const SLICES_TO_PERSIST = ['listPreferences']
mockState = { listPreferences: { sortByHeight: true } }

// ✅ GOOD: Generic test data
const SLICES_TO_PERSIST = ['testSlice']
mockState = { testSlice: { testProp: true } }
```

**No Feature-Specific Details Check:**

- [ ] Are action types hard-coded as `'featureName/action'`? If YES → Use generic names
- [ ] Are state shapes tied to specific features? If YES → Use generic object structures
- [ ] Could a colleague understand the test without knowing about Pokemon features? If NO → Make it generic

### Before Writing Feature Code

**Architecture Check:**

- [ ] Am I putting business logic in components? If YES → Move to hooks/use-cases
- [ ] Am I directly accessing infrastructure in components? If YES → Move to hooks
- [ ] Are my components humble (only orchestrating hooks)? If NO → Extract logic
- [ ] Did I follow TDD (tests first, then code)? If NO → Write tests now

**Dependency Injection Check:**

- [ ] Am I hard-coding dependencies instead of passing them? If YES → Add DI
- [ ] Can I test this without rendering React? If NO → Add DI
- [ ] Are dependencies configurable? If NO → Add configuration parameter

**Example Red Flag:**

```typescript
// ❌ BAD: Hard-coded dependency
const repository = new HttpPokemonRepository()

// ✅ GOOD: Injected dependency
function usePokemonList(repository: PokemonRepository) {}
```

### Quick Implementation Ritual

Before you start coding:

1. **Read relevant constraints** - What rules apply to this code?
2. **State them explicitly** - Write down which constraints you must follow
3. **Design for those constraints** - Shape your code to satisfy them
4. **Implement with verification** - After writing, verify constraint compliance

This ritual takes 2 minutes but prevents hours of rework.

## YAGNI Principle (You Aren't Gonna Need It)

**Core Rule:** Only implement what is **strictly necessary** to solve the current problem. Stay within scope.

**What we build:**

- ✅ Features explicitly requested or required
- ✅ Infrastructure for scalability, flexibility, and agnosticism (e.g., configuration-based middleware)
- ✅ Risk mitigation (error handling, validation)

**What we DON'T build:**

- ❌ "Nice to have" features
- ❌ Speculative functionality ("we might need this later")
- ❌ Extra actions, selectors, or helpers not currently used
- ❌ Abstractions before they're needed

**Example - Redux Slice:**

```typescript
// ❌ BAD: Over-engineered for future use
export const slice = createSlice({
	name: 'preferences',
	initialState: { sortByHeight: false, sortByName: false, theme: 'light' },
	reducers: {
		toggleSortByHeight: (state) => {
			state.sortByHeight = !state.sortByHeight
		},
		toggleSortByName: (state) => {
			state.sortByName = !state.sortByName
		}, // NOT NEEDED
		setSortByHeight: (state, action) => {
			state.sortByHeight = action.payload
		}, // NOT NEEDED
		resetPreferences: () => initialState, // NOT NEEDED
		setTheme: (state, action) => {
			state.theme = action.payload
		} // NOT NEEDED
	}
})

// ✅ GOOD: Only what we need NOW
export const slice = createSlice({
	name: 'preferences',
	initialState: { sortByHeight: false },
	reducers: {
		toggleSortByHeight: (state) => {
			state.sortByHeight = !state.sortByHeight
		}
		// Add more ONLY when requirements arrive
	}
})
```

**When to add more:**

- When a new requirement explicitly asks for it
- Not before

**Benefits:**

- Less code to maintain
- Faster implementation
- Easier to test
- Simpler to understand
- No unused code

## Development Guidelines

### Shared UI Components Rule

**Elements in `src/ui` must be instantiated in at least 2 different features.**

- If a component is used in only one feature, extract it into that feature's folder instead
- This prevents premature abstraction and keeps components close to their usage
- Only promote to `src/ui` when genuine reuse across features is established

Example:

- ✅ `LoadingMessage` used in `pokemon-list` AND `select-pokemon-type` → stays in `src/ui`
- ❌ `SpecializedCard` only used in `pokemon-list` → move to `src/features/pokemon-list/`

### Adding New Features

1. **Start with Domain Layer**:

   - Define entities as simple data containers (classes with readonly properties)
   - Define ports (repository interfaces)
   - Add domain constants if needed
   - ⚠️ **Skip tests if entities have no behavior** (YAGNI - tests start at Repository layer)
   - ✅ **Write tests FIRST if entities need behavior** (methods with logic - use TDD)

2. **Create Use Cases**:

   - Implement business logic in `application/use-cases/`
   - Write tests mocking repository interfaces

3. **Implement Adapters**:

   - Create HTTP adapters in `adapters/http/`
   - Add DTOs and mappers
   - Test with mocked fetch

4. **Build React Integration**:

   - Create hooks in `application/hooks/`
   - Test with React Testing Library

5. **Add UI Components**:
   - Feature components connect to hooks
   - Presentational components remain pure

### Testing New Code

- Test each layer independently
- Mock external dependencies (APIs, browser APIs)
- Use co-located `__tests__/` directories
- Follow existing test patterns for consistency
