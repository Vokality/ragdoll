import { describe, expect, it } from "bun:test";
import { approvalDetails, withoutGeneratedIds } from "./approval-details.js";

const NOTE_ID = "5f021e68-26a1-4312-8cbc-351c588c1ada";

describe("approvalDetails", () => {
  it("writes argument names and values in plain language", () => {
    expect(
      approvalDetails({
        dueDate: "Friday",
        notify_team: true,
        pageURL: "https://example.com",
        labels: ["home", "urgent"],
        assignee: null,
        address: { postalCode: "1100", city: "Lisbon" },
        attendees: [{ name: "Ana" }, { name: "Rui" }],
        comment: "",
      }),
    ).toEqual([
      { label: "Due date", value: "Friday" },
      { label: "Notify team", value: "Yes" },
      { label: "Page URL", value: "https://example.com" },
      { label: "Labels", value: "home, urgent" },
      { label: "Assignee", value: "None" },
      { label: "Address", value: "Postal code: 1100\nCity: Lisbon" },
      { label: "Attendees", value: "Name: Ana\nName: Rui" },
      { label: "Comment", value: "Empty" },
    ]);
  });

  it("prefers the titles in the tool's input schema", () => {
    expect(
      approvalDetails(
        { q: "ferns", n: 3 },
        { type: "object", properties: { q: { title: "Search for" }, n: {} } },
      ),
    ).toEqual([
      { label: "Search for", value: "ferns" },
      { label: "N", value: "3" },
    ]);
  });

  it("never hides an argument that reads like another one", () => {
    expect(approvalDetails({ dueDate: "Friday", due_date: "Monday" })).toEqual([
      { label: "Due date", value: "Friday" },
      { label: "due_date", value: "Monday" },
    ]);
  });

  it("says how much it left out", () => {
    const [text] = approvalDetails({ body: "a".repeat(650) });
    expect(text?.value).toEndWith("… (50 more characters)");
    const many = Object.fromEntries(
      Array.from({ length: 14 }, (_, index) => [`field${index}`, index]),
    );
    expect(approvalDetails(many).at(-1)).toEqual({
      label: "More",
      value: "2 more values are not shown",
    });
  });
});

it("leaves out only generated IDs", () => {
  expect(
    withoutGeneratedIds({ noteId: NOTE_ID, title: "Trip", issue: "ENG-12" }),
  ).toEqual({ title: "Trip", issue: "ENG-12" });
});
