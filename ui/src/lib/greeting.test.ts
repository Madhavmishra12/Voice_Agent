import { describe, expect, it } from "vitest";

import { greetingName } from "./greeting";

describe("greetingName", () => {
    it("shows the account's full name", () => {
        expect(greetingName({ name: "Madhav  Kumar", email: "m@x.com" })).toBe("Madhav Kumar");
    });
    it("ignores placeholder names and makes the email readable", () => {
        expect(greetingName({ name: "Local User", email: "priya.shah@x.com" })).toBe("Priya Shah");
        expect(greetingName({ name: "priya123@example.com", email: "priya123@example.com" })).toBe("Priya");
    });
    it("returns undefined without any identity", () => {
        expect(greetingName(null)).toBeUndefined();
        expect(greetingName({ email: "123@x.com" })).toBeUndefined();
    });
});
