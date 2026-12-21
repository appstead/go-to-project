# Engineering Principles

Design principles for this TypeScript/Node.js VS Code extension. Load this file when designing modules, reviewing abstractions, or when the task involves structural decisions.

---

## SOLID

### S — Single Responsibility
Every module, class, or function is responsible for one thing. If you struggle to name a type in one word — it does too much.

Here: `extension.ts` only wires `activate()` — commands, the heartbeat timer, listeners, disposables. Logic that does not need the `vscode` API (cross-window state, git branch, icons, paths) lives in `src/core/`, which does not import `vscode`, so it runs under `node --test` against the build.

### O — Open/Closed
Code is open for extension via interfaces and composition, closed for modification. Add new types — do not break existing ones.

In TS: extend via `interface` merging or union variants, not by patching an existing class. A new kind of quick pick row is a new union variant plus one `case`.

### L — Liskov Substitution
Any implementation of an interface must be substitutable for any other. Implement an interface fully or do not implement it at all. A partial implementation is a hidden bug. A test fake must honour the same contract as the real implementation.

### I — Interface Segregation
Small, precise interfaces beat large ones. An interface with a single method is normal and desirable. Prefer many narrow contracts over one wide one.

```typescript
// bad — caller must depend on methods it doesn't use
interface WindowStore {
  open(own: ProjectUri | null): Promise<ProjectUri[]>;
  heartbeat(own: ProjectUri | null): Promise<void>;
  focus(own: ProjectUri): Promise<void>;
}

// good — split by consumer
interface OpenProjects { open(own: ProjectUri | null): Promise<ProjectUri[]>; }
interface Heartbeat { heartbeat(own: ProjectUri | null): Promise<void>; }
interface FocusTracker { focus(own: ProjectUri): Promise<void>; }
```

### D — Dependency Inversion
Depend on abstractions (interfaces/types), not concrete implementations. Inject dependencies via constructor parameters or function arguments.

The candidates in this repo are the edges: the storage folder, the clock, the `vscode` API. `WindowRegistry` takes the folder and `now` as arguments, so its tests run on a temp folder and a clock of their own.

```typescript
// bad — hardcoded dependency
class WindowRegistry {
  private readonly now = Date.now;
}

// good — injected, with the real one as the default
interface WindowRegistryArgs { dir: string; windowId: WindowId; now?: () => number; }
class WindowRegistry {
  private readonly now: () => number;
  constructor({ now = Date.now }: WindowRegistryArgs) { this.now = now; }
}
```

---

## KISS — Keep It Simple

- The simplest solution that solves the task is the correct solution.
- Do not anticipate future requirements. Write code for today's task.
- If a colleague won't understand the code in 30 seconds — simplify.
- Complexity in the name of "flexibility" without a concrete need is the enemy.
- Function with 3+ positional arguments → replace with an options object. Easier to read at the call site, impossible to mix up order, easy to add fields without breaking the signature:

```typescript
// bad
function pick(items: readonly Item[], title: string, placeholder: string, value: string) {}

// good
interface PickArgs {
  title: string;
  placeholder: string;
  value?: string;
}
function pick(items: readonly Item[], { title, placeholder, value = '' }: PickArgs) {}
```

---

## DRY — Don't Repeat Yourself

- Every piece of logic exists in one place. Duplication is a source of bugs.
- But: do not abstract prematurely. Three similar lines do not always require a function — wait for the fourth.
- DRY applies to *knowledge and logic*, not syntax. Similar-looking code may express different things.

---

## YAGNI — You Aren't Gonna Need It

- Do not write code that "might be needed". Write what is needed now.
- No stubs, flags, or parameters "for the future" without a concrete use-case.
- Delete dead code immediately. It does not "might be needed" — it rots.

In `vscode` API terms: do not wrap `vscode.window` / `vscode.workspace` in an adapter "for flexibility". Introduce an interface only at a seam you actually test or swap today.

---

## OOP in TypeScript

### Encapsulation
- Private class fields via `#field` syntax (runtime-private).
- `private` modifier in TS for compile-time enforcement.
- In modules: export only what the consumer needs; keep the rest module-local.

```typescript
export function createBranchCache() {
  const byPath = new Map<string, string>(); // not exposed

  function set(dir: string, branch: string): void { /* ... */ }

  return { set, get: (dir: string) => byPath.get(dir) }; // narrow public surface
}
```

### Disposables
Anything that registers a listener, watcher or timer is pushed to `context.subscriptions` or returned as a `vscode.Disposable`. A resource with no owner leaks across window reloads.

### Inheritance
Composition is usually the better choice over deep class hierarchies. Inheritance 2+ levels deep is a signal to reconsider the design.

### Polymorphism
Use TypeScript `interface`/`type` for formal contracts. Duck typing is fine for internal helpers; for module boundaries (core ↔ extension), explicit interfaces prevent silent breakage.

### Abstract classes
TypeScript supports `abstract class` natively. Use it when you need shared implementation + enforced override. For pure contracts with no shared implementation, prefer `interface`.
