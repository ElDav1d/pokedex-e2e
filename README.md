# 🎓 The Overengineered Pokemon Stats Dashboard

A **deliberately overengineered React-based Pokemon dashboard** designed as a **learning project** to study and understand **Clean Architecture** and **Hexagonal Architecture** patterns.

**Purpose:** This project intentionally applies enterprise-grade architectural patterns to a simple domain problem to explore advanced React patterns, custom virtualization techniques, comprehensive testing strategies, and clean code principles using the **PokeAPI**.

**Status (2026-12-03): suspended for an indefinite time.** What is done, what is suspended and what was never measured is in [`ROADMAP.md`](/ROADMAP.md).

## 🤖 **Agent Environment in One Minute**

Since November 2026 the repository is also the test bench of an **environment for coding agents**: the context, the guardrails and the deterministic checks that let an agent (Claude Code here) work on a ticket and leave the merge to a human. Every figure below says what it counts and how to check it.

| Piece           | What it does                                                                                                                                                                                              | What the figure counts, and how to check it                                                                                                                                                                                                                                                                                                                              |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Context         | `AGENTS.md` is a short index of rules ordered by priority; the long guides in `docs/` are read only for the task they cover                                                                               | 8,047 bytes loaded in every session (`wc -c AGENTS.md`), in place of one file of 94,043 bytes (`git show 5cefb01^1:CLAUDE.md \| wc -c`)                                                                                                                                                                                                                                  |
| Agent hooks     | After each edit, ESLint runs on the edited file and reports only the problems that edit added. Before the agent finishes, a gate runs format, lint ratchet, typecheck and tests, and blocks up to 3 times | 41 tests of the hooks (`node --test qa/hooks/*.test.mjs`). Measured once, on one machine and one seeded case (2026-11-09): a new `any` reaches the agent as 132 bytes, against 7,285 bytes of `pnpm lint`; four seeded failures as 961 bytes, against 9,728 bytes of the four raw outputs. It is the size of the feedback, not agent performance (`docs/AGENT_HOOKS.md`) |
| ESLint ratchet  | The known lint problems are counted per file and a file may never gain one; inline disable comments have no effect                                                                                        | 54 known problems in 9 files, none in production code: 8 files under `__tests__/` and one type declaration (`pnpm qa:eslint`, `qa/eslint-baseline.json`)                                                                                                                                                                                                                 |
| Mutation oracle | Stryker changes the production code one step at a time; a test migration PR fails if a change the tests detected stops being detected                                                                     | 856 mutants in 63 files: 632 killed, 193 survived, 22 with no coverage, 9 errors. Score 74.62 % = 632 / (632 + 193 + 22). Measured in CI on 2026-11-12, two jobs with identical reports; production code has not changed since (`node qa/mutation-compare.mjs stale qa/mutation-baseline.json`). Details in `docs/MUTATION_TESTING.md`                                   |
| Migration guard | A PR from a `test/msw-*` branch may change only tests, may not disable a test and may not lower the `expect` count of a file                                                                              | Seen failing on purpose in Actions on 2026-11-12: a probe PR (#8) with three seeded violations got the three messages (`docs/MIGRATION_GUARDS.md`, "Validated in Actions")                                                                                                                                                                                               |
| Run scorecards  | One scorecard per PR an agent worked on: autonomy, cost and rules met                                                                                                                                     | 2 PRs in the table, #25 and #33: USD 0.22 and 0.69, the tokens of the session at list price (`qa/agent-prices.json`), not an invoice (`docs/AGENT_RUNS.md`)                                                                                                                                                                                                              |
| Their own tests | The ratchet, the hooks, the guard, the mutation comparator and the scorecard are tested code                                                                                                              | 194 tests (`pnpm qa:test`), run in CI next to the 240 tests of the app in 51 files (`pnpm test`)                                                                                                                                                                                                                                                                         |

**What it has been used for.** Four tickets of a test refactor (#12 to #15), each in one commit that names the model as co-author, with a human choosing the ticket, reviewing and merging.

**Where the issues and pull requests are.** This repository was created on 2026-12-03 from the project's private working repository. The issue and pull request numbers cited here, in `ROADMAP.md`, in `docs/` and in the merge commits are that repository's, and so are the Actions runs cited as evidence: they cannot be opened from this one.

**What it has not shown.** Whether it makes an agent faster or better: the comparison with and without the environment was never run. And how it holds on production code: no PR has changed production code since the hooks were merged. Both are under "Not measured" in [`ROADMAP.md`](/ROADMAP.md).

## 🎯 **Project Overview**

A comprehensive Pokemon data visualization tool that allows users to browse, filter, and analyze Pokemon information with a focus on performance, accessibility, and modern web development practices.

## 🏗️ **Technical Architecture**

### **Frontend Stack:**

- **React 19** with TypeScript
- **Vite** for build tooling
- **React Router** for navigation
- **Tailwind CSS** for styling
- **Custom Virtual Scrolling** implementation
- **Vitest** for comprehensive testing

### **Hexagonal Architecture (Ports & Adapters)**

The application implements clean architecture principles with clear separation of concerns across layers:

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

**Key Architectural Patterns:**

- **Ports & Adapters** - Infrastructure depends on Domain (implements the interfaces); Domain defines interfaces; infrastructure provides implementations
- **Dependency Injection** - Configuration injected into hooks for testability
- **Value Objects** - Immutable domain concepts with self-validation
- **DTO Mapping** - HTTP responses mapped to domain entities in adapter layer
- **URL-Based State** - React Router's `useSearchParams` for type selection (no Redux/MobX)

### **Advanced Technical Implementations:**

#### **Custom Virtual Scrolling System:**

- **Browser-native scrolling** - Uses main browser scrollbar instead of container scrolling
- **Responsive grid virtualization** - Adapts to different screen sizes:
  - Mobile: 2 columns
  - Tablet: 3 columns
  - Desktop: 5 columns
- **Performance optimized** - Only renders visible items plus overscan buffer
- **Accessibility compliant** - Maintains semantic HTML structure (`<ul>` → `<li>`)

#### **Testing Strategy:**

- **TDD Approach with Layered Tests**

  - **Unit Tests (Foundation)** - Domain, Application, and Infrastructure layers
    - Pure logic testing without framework dependencies
    - Fast execution, 100% coverage target
  - **Integration Tests (Safeguard)** - Pages and component composition
    - Outside-in testing from user perspective
    - HTTP responses mocked, not external E2E tools

- **Mock Organization**

  - **Feature-level mocks** - Centralized in `__tests__/mocks.ts` at feature root
  - **Page-level mocks** - Scoped to `pages/{page}/__tests__/mocks.ts` for HTTP responses
  - **Consistent test data** - All tests within a feature use the same mock instances

- **Test Coverage**
  - Domain logic: entities, value objects, business rules
  - Application layer: use cases, view models, orchestration
  - Infrastructure: HTTP adapters, browser APIs, state management
  - UI: component composition and user interactions

## 🚀 **Key Features Implemented**

#### ✅ **Complete Features:**

- **Pokemon Type Selection** - Choose Pokemon by type
- **Virtualized Pokemon List** - High-performance scrolling for large datasets
- **Pokemon Detail Pages** - Individual Pokemon statistics and information
- **Height-based Sorting** - Order Pokemon by height
- **Evolution Chain Navigation** - Browse Pokemon evolution lines
- **Type-based Navigation** - Jump between Pokemon of the same type

## 📋 **Development Backlog**

### **Basic Features:**

- **Pokemon Type Listing**
  - ✅ As a Pokemon trainer, I want to choose a Pokemon type and see a list of Pokemon of that type
- **Pokemon Detail Page**
  - ✅ From the listing, I want to click on a Pokemon and see its image and stats

### **Intermediate Features:**

- **List Filtering & Sorting**
  - ✅ **Filtering:** Filter the Pokemon list by name and height range
  - ✅ **Sorting:** Sort the Pokemon list by height
- **Enhanced Pokemon Details**
  - ✅ **Evolution Navigation:** If a Pokemon has evolutions, access the evolution Pokemon's details
  - ✅ **Type Navigation:** Click on a Pokemon's type to see all Pokemon of that type

### **Advanced Features:**

- **Pokemon Comparison**
  - ⚠️ Select two Pokemon from the list and get a bar chart comparing 5 of their stats

### **Complex Features:**

- **Move-based Analysis**
  - ⚠️ Select two moves and get a bar chart comparing the number of Pokemon of each primary type that can learn them

## 🎨 **UI/UX Features**

- **Semantic HTML** - Proper accessibility structure
- **Loading states** - User feedback during API calls
- **Hover effects** - Interactive card animations
- **Responsive typography** - Scales appropriately across devices
- **Error handling** - Graceful degradation for API failures

## 📊 **Performance Characteristics**

- **Scalable rendering** - Handles hundreds of Pokemon without performance degradation
- **Memory efficient** - Only DOM nodes for visible items exist at any time
- **Smooth scrolling** - Maintains 60fps even with large datasets
- **Responsive design** - Adapts seamlessly across all device sizes

## 🔧 **Development Workflow**

- **TypeScript** for type safety and strict mode enforcement
- **ESLint/Prettier** for code quality and formatting
- **Vitest** for unit and integration testing with layered approach
- **Hot module replacement** for development efficiency
- **Hexagonal architecture** for maintainable, testable code organization
- **Dependency injection** for decoupled component design

## 📈 **Project Status**

### **Hexagonal Architecture Refactoring: 🚧 WORK IN PROGRESS (Learning Project)**

This is an **intentional overengineering exercise** to study and understand Clean and Hexagonal Architecture patterns. The codebase is undergoing a gradual refactoring to implement these patterns with clear separation of concerns across domain, application, and infrastructure layers.

**Note:** This is a pragmatic trade-off between learning architectural patterns and practical development. In production, many of these patterns would be considered over-architected for a simple Pokemon browsing application.

#### **✅ Fully Refactored to Hexagonal Architecture:**

- **`pokemon-list` Feature** - Complete hexagonal architecture:

  - ✅ Domain and application layers implemented
  - ✅ Repository pattern and HTTP adapters
  - ✅ DI pattern with function overloads for testing
  - ✅ Comprehensive testing across all layers

- **`select-pokemon-type` Feature** - Complete end-to-end implementation:

  - ✅ Domain layer: Entities and value objects
  - ✅ Application layer: Use cases for business logic
  - ✅ Infrastructure layer: HTTP adapters and React hooks
  - ✅ **Dependency Injection Pattern**: Function overloads for testable hooks
    - Production: `usePokemonTypes()` - infrastructure created internally
    - Testing: `usePokemonTypes(mockRepository)` - dependency injection for isolated testing
  - ✅ Components remain "humble" - zero infrastructure knowledge
  - ✅ Comprehensive testing: Unit tests per layer + integration tests
  - ✅ URL-specific fetch mocking for endpoint isolation
  - ✅ Complete UI state verification (loading → success/error)

- **`pokemon-detail` Feature** - Complete hexagonal architecture:
  - ✅ Domain layer: Entities (PokemonDetail, EvolutionChain) and value objects (PokemonStat, PokemonReference)
  - ✅ Application layer: Use cases (GetPokemonDetail, GetEvolutionChain, GetPokemonsByType) and view models
  - ✅ Infrastructure layer: HTTP adapters (HttpPokemonDetailRepository) and React hooks with DI
  - ✅ **Dependency Injection Pattern**: Function overloads for testable hooks
    - `usePokemonDetail(pokemonName)` - production use
    - `usePokemonDetail(pokemonName, mockRepository)` - testing with mocked repository
  - ✅ Components are "humble" - PokemonDetail, PokemonEvolutions, PokemonStats use only hooks
  - ✅ Evolution chain logic extracted to `EvolutionChain` entity with behavior and tests
  - ✅ Stats visualization extracted to `useStatsGraph` hook (D3 integration)
  - ✅ Type-based Pokemon fetching extracted to `usePokemonsByType` hook
  - ✅ Comprehensive testing: Unit tests per layer + integration tests
  - ✅ Complete UI state coverage (loading, error, success)

#### **⚠️ Partially Refactored:**

- NONE

#### **Definition of "Fully Refactored" (Our Criteria):**

1. Domain layer with entities and value objects
2. Application layer with use cases/view models
3. Infrastructure layer with HTTP adapters
4. React hooks with dependency injection (function overloads)
5. Components without direct infrastructure instantiation
6. Unit tests for each layer
7. Integration tests with endpoint-specific mocking
8. Complete UI state coverage (loading, error, success)
9. Documentation of the patterns used: `AGENTS.md` and the guides in `docs/`

**Status Summary**: Three features (`pokemon-list`, `select-pokemon-type`, `pokemon-detail`) are fully refactored to Hexagonal Architecture with comprehensive testing and dependency injection patterns.

This learning project demonstrates how Clean and Hexagonal Architecture principles can be applied to React applications, even when not strictly necessary for the business domain.

---

## 🚀 **Getting Started**

## Prerequisites:

You need Node.js (with Corepack, bundled with Node) on your machine. The project pins pnpm 10.6.5 through the `packageManager` field. To check your setup, run:

```bash
node -v
```

```bash
corepack enable
pnpm -v   # 10.6.5
```

## Clone the repository:

```
git clone https://github.com/ElDav1d/pokedex-e2e.git
```

## Install dependencies:

```
corepack enable
pnpm install
```

## Available Scripts

`pnpm dev` to run in development mode
