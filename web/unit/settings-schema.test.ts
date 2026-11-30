import { describe, expect, test } from "bun:test";
import { coerce, controlFor, initialValues, stepFor } from "../src/ext/SchemaForm";

describe("extension forms: the control for each property", () => {
  test("a boolean is a switch, numbers are stepped, the rest is text", () => {
    expect(controlFor({ type: "boolean" })).toBe("switch");
    expect(controlFor({ type: "integer", minimum: 0, maximum: 10 })).toBe("amount");
    expect(controlFor({ type: "number" })).toBe("amount");
    expect(controlFor({ type: "string" })).toBe("text");
    expect(controlFor({})).toBe("text");
  });

  test("a set of values: a bar for a few short ones, chips for more, a list to search for many", () => {
    expect(controlFor({ enum: ["low", "medium", "high"] })).toBe("segments");
    expect(controlFor({ enum: [1, 2, 3, 4, 5] })).toBe("segments");
    expect(controlFor({ enum: ["a", "b", "c", "d", "e", "f"] })).toBe("chips");
    expect(controlFor({ enum: ["a rather long choice", "another"] })).toBe("chips");
    expect(controlFor({ enum: Array.from({ length: 13 }, (_, i) => `v${i}`) })).toBe("list");
    // a boolean stays a switch even with its two values listed; nothing listed is no set
    expect(controlFor({ type: "boolean", enum: [true, false] })).toBe("switch");
    expect(controlFor({ type: "string", enum: [] })).toBe("text");
  });

  test("one step: whole numbers by one, a short range of other numbers by a tenth or a hundredth", () => {
    expect(stepFor({ type: "integer", minimum: 0, maximum: 1 })).toBe(1);
    expect(stepFor({ type: "number", minimum: 0, maximum: 1 })).toBe(0.01);
    expect(stepFor({ type: "number", minimum: 0, maximum: 5 })).toBe(0.1);
    expect(stepFor({ type: "number", minimum: 0, maximum: 500 })).toBe(1);
    expect(stepFor({ type: "number" })).toBe(1);
  });

  test("what goes out is unchanged: numbers as numbers, an optional value never set left out", () => {
    const schema = { properties: { name: { type: "string" }, n: { type: "integer", minimum: 1 }, level: { enum: ["low", "high"] }, on: { type: "boolean" } }, required: ["name"] };
    const v = initialValues(schema, { name: "a" });
    expect(v).toEqual({ name: "a", on: false });
    // the stepper sets a number, the choice sets the schema's own value
    expect(coerce(schema, { ...v, n: 3, level: "high" })).toEqual({ name: "a", on: false, n: 3, level: "high" });
    expect(coerce(schema, v)).toEqual({ name: "a", on: false });
  });
});
