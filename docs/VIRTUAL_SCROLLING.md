# Custom virtual scrolling

How the virtual grid works, how it is configured and what to touch when modifying it.

Indexed from `AGENTS.md`. Moved verbatim from the former `CLAUDE.md` (2026-11-26); only references to that file were updated.

## Custom Virtual Scrolling System

The application features a sophisticated responsive virtual scrolling implementation optimized for grid layouts.

### Architecture

**Core Logic**: `VirtualGridCalculator` (framework-agnostic)

- Calculates visible items based on scroll position
- Responsive column calculation (2/3/5 columns)
- Position calculation with transform for performance

**React Integration**: `useVirtualGridList` hook

- Listens to `window.scroll` and `window.resize`
- Uses browser native scrolling (not container scrolling)
- Memoized for performance

### Configuration

Located in `src/features/pokemon-list/domain/constants.ts`:

```typescript
export const pokemonListConfig = {
	gap: 16, // Pixels between items
	itemHeight: 200, // Item height in pixels
	overscan: 5 // Extra items rendered outside viewport
}

export const responsiveBreakpoints = {
	desktopMinWidth: 768, // ≥768px = 5 columns
	tabletMinWidth: 640, // ≥640px = 3 columns
	mobileColumns: 2 // <640px = 2 columns
}
```

### Performance Characteristics

- Only renders visible items + overscan buffer (5 items)
- Handles 100+ items without performance degradation
- Maintains 60fps scrolling
- Memory efficient (no off-screen DOM nodes)

### Modifying Virtual Scrolling

- Core logic in `VirtualGridCalculator` (framework-agnostic)
- Configuration in `domain/constants.ts`
- React integration in `useVirtualGridList` hook
- Test responsive behavior at different breakpoints
