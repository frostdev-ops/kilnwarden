// A read the server refuses this role (403) is not a failure to try again: the kit's LoadError says whose it is not
// (0.2.1). Every other failed read keeps "did not load" and Try again.
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ApiError } from "../src/api/http";
import { LoadError } from "../src/ui/kit";

const html = (error: unknown) => renderToStaticMarkup(<LoadError what="The mod list" error={error} retry={() => {}} />);

describe("a failed read", () => {
  test("refused for this role: said so, with who can change it, and no Try again", () => {
    const h = html(new ApiError(403, "forbidden", "needs permission updates.view"));
    expect(h).toContain("Your role may not see the mod list");
    expect(h).toContain("Needs permission updates.view.");
    expect(h).toContain("Ask the server&#x27;s owner for a role that has it.");
    expect(h).not.toContain("Try again");
    expect(h).not.toContain("did not load");
    expect(h).toContain('role="status"');
  });

  test("a failure: what did not load, why, and Try again", () => {
    const h = html(new ApiError(500, "internal", "the activity store is busy"));
    expect(h).toContain("The mod list did not load");
    expect(h).toContain("The activity store is busy.");
    expect(h).toContain("Try again");
    expect(h).toContain('role="alert"');
  });

  test("a proof that is needed is not a refusal for the role", () => {
    const h = html(new ApiError(403, "reauth_required", "confirm it is you"));
    expect(h).toContain("The mod list did not load");
    expect(h).toContain("Confirm it is you in the dialog, then try again.");
  });
});
