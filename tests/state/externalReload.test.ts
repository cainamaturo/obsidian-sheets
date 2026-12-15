import { describe, expect, it } from "vitest";
import { classifyExternalReload } from "../../src/state/externalReload";

describe("classifyExternalReload", () => {
  it("returns noop when content matches last serialized state on non-clear reload", () => {
    expect(
      classifyExternalReload({
        clear: false,
        hasStore: true,
        isDirty: false,
        sameAsLastSaved: true,
      }),
    ).toBe("noop");

    expect(
      classifyExternalReload({
        clear: false,
        hasStore: true,
        isDirty: true,
        sameAsLastSaved: true,
      }),
    ).toBe("noop");
  });

  it("returns conflict when disk changed while local store has unsaved edits", () => {
    expect(
      classifyExternalReload({
        clear: false,
        hasStore: true,
        isDirty: true,
        sameAsLastSaved: false,
      }),
    ).toBe("conflict");
  });

  it("returns apply when store is clean, absent, or clear is true", () => {
    expect(
      classifyExternalReload({
        clear: false,
        hasStore: true,
        isDirty: false,
        sameAsLastSaved: false,
      }),
    ).toBe("apply");

    expect(
      classifyExternalReload({
        clear: true,
        hasStore: true,
        isDirty: true,
        sameAsLastSaved: false,
      }),
    ).toBe("apply");

    expect(
      classifyExternalReload({
        clear: false,
        hasStore: false,
        isDirty: false,
        sameAsLastSaved: false,
      }),
    ).toBe("apply");
  });
});
