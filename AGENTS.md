# AGENTS

## Rules

- **`main` is the base branch.** Base branches and worktrees on `origin/main`, target PRs at `main`, and diff against `origin/main` unless told otherwise.

## Style Guide

These apply to new and changed code. Do not rewrite untouched code just to match them.

- **Validate once, at the boundary.** Parse unknown input with the Zod schemas from `@autix/contracts` where it enters (controllers, SSE parsing, `ComponentRenderer`), then pass typed values inward. Do not re-check fields a schema already guarantees.
- **Ask before adding speculative robustness.** Before adding complexity for a speculative or vanishingly unlikely race or security edge case, explain the concrete failure mode, likelihood, and complexity cost to the user and get their buy-in. Do not silently expand scope for theoretical robustness.
- **No `any`.** Use `unknown` plus a schema or type guard.
- **Model exclusive states as a discriminated union.** Use one tag field (`type`, `status`) with per-variant data, not several booleans or nullable fields that must agree.
- **Do not extract single-use helpers preemptively.** Inline the logic unless the helper is reused, hides a genuinely complex boundary, or has a name that clearly helps the caller.
- **Make the main function read as the happy path.** When a function has several validation branches, move them into small named helpers below it (for example `requireConfig`, `readMetadata`), not into many one-line wrappers.
- **Prefer `const` over `let`, and early returns over `else`.** Use a ternary or an early return instead of reassigning a variable.

  ```ts
  // Good
  const label = done ? 'Done' : 'Pending'
  if (!state) return null
  return render(state)

  // Bad
  let label
  if (done) label = 'Done'
  else label = 'Pending'
  ```

- **Comment the non-obvious only.** Write comments for surprising constraints and behavior, not for obvious assignments or control flow.
- **Load heavy frontend modules lazily.** In `clients/chat-web`, use `next/dynamic` or a dynamic `import()` for large components or libraries needed only on some paths, and keep the import inside the branch that needs it.
- **Tests exercise the real implementation.** Do not copy the logic under test into the test to compute the expected value; assert against concrete expected output.

## UI

- **Read `clients/chat-web/DESIGN.md` before changing UI.** It holds the Liquid Glass tokens, light/dark rules, component choices, motion patterns, and the acceptance checklist; the rules below are its summary.
- **Use Liquid Glass UI for controls and keep `components/liquid-glass/` verbatim.** Buttons, toolbars, tabs, inputs, dialogs, popovers, dropdown menus, and toasts come from `components/liquid-glass/`. Never edit shader constants, spring values, or engine code inside `components/liquid-glass/`; customize through props, classes, and `--glass-tint`. Use HeroUI only for complex non-glass controls (`RangeCalendar`, `NumberField`, `Drawer`, `Modal`, `Tooltip`, `Disclosure`).
- **Put glass on controls, plain panels for layout.** Sidebars, drawers, chat columns, and reading cards stay plain themed panels. Use `material="clear"` only over real DOM visuals (photography, gradients, SVG map, scrolling lists); use `material="tinted"` with an explicit `bg-*` class over flat backgrounds.
- **Support light and dark themes everywhere.** Use semantic theme tokens from `app/globals.css` (`surface-*`, `text-*`, `border-*`, `accent-*`), never hardcoded `bg-white`, `text-white`, or raw hex values in components.
- **Let the layout do the explaining.** Avoid unnecessary secondary labels and descriptions.
- **Manage UI as components backed by design tokens.** Build UI from components, and define style and color as a system of variables (design tokens) so the look stays consistent across light and dark modes.
- **Choose components by semantics.** Pick each component for its correct meaning and use case, keep one row height (`sm` = 32 px, `md` = 40 px, `lg` = 48 px) per control row, and keep at least 8 px (`gap-2`) between separate glass buttons.
- **Manage corner radii with global variables.** Use one set of global radius variables and keep nested radii concentric (inner radius = outer radius − inset).
- **Use a global spacing scale in multiples of 4.** Assign spacing by how elements nest logically: tighter inside a group, wider between groups.
- **Remove unnecessary UX copy.** Keep only the core heading and key label-value text. Fold optional explanations into tooltips or popovers.

<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": false` in the root `turbo.json` or `turbo.jsonc` to opt out; this does not remove an existing block. Keep the block committed with your work to avoid an uncommitted change on the next agent invocation.
<!-- END:turborepo-agent-rules -->
