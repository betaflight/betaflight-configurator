import { beforeEach, describe, expect, it, vi } from "vitest";

// Record the boxes queried, so the box geometry can be checked without real border data.
const boxes: number[][] = [];
vi.mock("@rapideditor/country-coder", () => ({
    featuresContaining: (box: number[]) => {
        boxes.push(box);
        return [];
    },
}));

const { countriesNear } = await import("../../src/js/notam/countries");

describe("countriesNear search boxes", () => {
    beforeEach(() => {
        boxes.length = 0;
    });

    it("uses every longitude when the circle reaches a pole", async () => {
        await countriesNear(89.95, 0, 50_000);
        expect(boxes).toEqual([[-180, expect.any(Number), 180, 90]]);
    });

    it("sizes the box at the circle's poleward edge", async () => {
        // At 88° N with 100 km, the circle spans ~47° of longitude at its northern edge (88.9° N).
        await countriesNear(88, 0, 100_000);
        expect(boxes).toHaveLength(1);
        const [west, , east] = boxes[0];
        expect(east).toBeGreaterThan(40);
        expect(west).toBeLessThan(-40);
    });

    it("splits a box that crosses ±180°", async () => {
        await countriesNear(-29.3, 179.9, 195_000);
        expect(boxes).toHaveLength(2);
        expect(boxes[0][2]).toBe(180);
        expect(boxes[1][0]).toBe(-180);
        expect(boxes[1][2]).toBeLessThan(-177);
    });
});
