import { describe, expect, it } from "vitest";

import { formatBytes, parseFaqCsv } from "./knowledgeBaseApi";

describe("parseFaqCsv", () => {
    it("reads rows, skips the header and keeps quoted commas", () => {
        const csv = 'question,answer\nWhat is the price?,"₹4,999 per quarter"\r\nWho is it for?,"Students, job seekers"\n,\n';
        expect(parseFaqCsv(csv)).toEqual([
            { question: "What is the price?", answer: "₹4,999 per quarter" },
            { question: "Who is it for?", answer: "Students, job seekers" },
        ]);
    });
    it("handles escaped quotes and drops incomplete rows", () => {
        expect(parseFaqCsv('Say "hi"?,"He said ""hi"""\nOnly question,')).toEqual([
            { question: 'Say "hi"?', answer: 'He said "hi"' },
        ]);
    });
});

describe("formatBytes", () => {
    it("formats sizes", () => {
        expect(formatBytes(0)).toBe("0 KB");
        expect(formatBytes(2048)).toBe("2 KB");
        expect(formatBytes(5 * 1024 * 1024)).toBe("5 MB");
    });
});
