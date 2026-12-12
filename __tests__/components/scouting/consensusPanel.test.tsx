// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, within } from "@testing-library/react";
import ConsensusPanel from "@/components/scouting/consensus/ConsensusPanel";
import { DEFAULT_DYNASTY_WEIGHTS, projectedCapital, type DynastyBreakdown } from "@/lib/scouting/dynastyScore";
import type { ProspectWithStats } from "@/lib/types";
import { consensusHistory, type ConsensusKeep, type ConsensusUpload, type ConsensusUploadRow } from "@/lib/scouting/consensusHistory";
import type { ConsensusSaveResult } from "@/components/scouting/shared/hooks/useConsensusUploads";

// Big Board → Consensus board (stage 6 of the 2026-11-26 scouting plan):
// upload, review, save. Since W1 (2026-12-12) the upload is kept, and the
// panel shows who rose or fell and the list's names not on the user's lists.

afterEach(cleanup);

const prospect = (id: string, name: string, position: string, school: string, extra: Partial<ProspectWithStats> = {}) =>
  ({ id, name, position, school, draft_class_year: 2027, draft_round: null, ...extra }) as ProspectWithStats;

const PROSPECTS = [
  prospect("cole", "Cam Coleman", "WR", "Texas"),
  prospect("garcia", "Jake Garcia", "QB", "Furman"),
  prospect("none", "Not Listed", "TE", "Iowa"),
  prospect("lopez", "Gio Lopez", "QB", "Wake Forest", { draft_class_year: 2028 }),
];
const CSV = [
  "Rank,Player Name,Position,College",
  "3,Colin Simmons,EDGE,Texas",
  "19,Cam Coleman,WR,Texas",
  "279,Gio Lopez,QB,Wake Forest",
  "1111,Jake Garcia,QB,Michigan",
  "211,Luke Lindenmeyer,TE,Nebraska",
].join("\n");

const dyn = (dynasty: number): DynastyBreakdown =>
  ({ aeScore: dynasty, rookieAge: null, window: null, flags: [], speed: null, lightInside: null, rushing: null, dynasty, draftCapital: null, projected: null, projectedUndrafted: false, gapDock: null, plus: null });

const SAVED: ConsensusSaveResult = { error: null, at: "2026-12-12T18:00:00.000Z", kept: true, replaced: false };

function renderPanel(onSave = vi.fn(async (): Promise<ConsensusSaveResult> => SAVED)) {
  render(
    <ConsensusPanel prospects={PROSPECTS} years={[2026, 2027, 2028]} defaultYear={null}
      dynasty={new Map([["cole", dyn(0.5)]])} weights={DEFAULT_DYNASTY_WEIGHTS} onSave={onSave} onClose={vi.fn()} />,
  );
  return onSave;
}

async function upload(text = CSV, name = "consensus-big-board-2027-20261127.csv") {
  fireEvent.change(screen.getByLabelText("Consensus big board CSV"), { target: { files: [new File([text], name, { type: "text/csv" })] } });
  await screen.findByText(/players read/);
}

describe("ConsensusPanel", () => {
  it("reads the CSV for the file's class and lays out what matched", async () => {
    renderPanel();
    await upload();
    expect((screen.getByLabelText("Class") as HTMLSelectElement).value).toBe("2027");
    expect(screen.getByText(/5 players read \(4 QB \/ RB \/ WR \/ TE\)/)).toBeTruthy();
    // The different-school Jake Garcia comes in unticked, to check.
    expect(screen.getByText(/To check \(1\)/)).toBeTruthy();
    expect((screen.getByRole("checkbox", { name: "Save Jake Garcia at consensus #1111" }) as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole("checkbox", { name: "Save Cam Coleman at consensus #19" }) as HTMLInputElement).checked).toBe(true);
    // Cam Coleman's row: picks 15–23, capital at 2× and his Dynasty+ once saved (half the gap between the two off).
    const row = screen.getByRole("checkbox", { name: "Save Cam Coleman at consensus #19" }).closest("tr")!;
    const cap = 2 * projectedCapital(19, "WR");
    expect(within(row).getByText("15–23")).toBeTruthy();
    expect(within(row).getByText(`+${cap.toFixed(2)}`)).toBeTruthy();
    expect(within(row).getByText(`+${(0.5 + cap - 0.5 * (cap - 0.5)).toFixed(2)}`)).toBeTruthy();
    expect(screen.getByText(/#279 Gio Lopez \(2028\)/)).toBeTruthy();
    expect(screen.getByText(/#211 Luke Lindenmeyer \(TE, Nebraska\)/)).toBeTruthy();
    expect(screen.getByText(/Not Listed \(TE\)/)).toBeTruthy();
  });

  it("saves the ticked ranks for the class", async () => {
    const onSave = renderPanel();
    await upload();
    fireEvent.click(screen.getByRole("checkbox", { name: "Save Jake Garcia at consensus #1111" }));
    fireEvent.click(screen.getByRole("button", { name: "Save the 2027 consensus: 2 ranked, 1 not on it" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const [year, ranks, keep] = onSave.mock.calls[0] as unknown as [number, Map<string, number>, ConsensusKeep];
    expect(year).toBe(2027);
    expect([...ranks].sort()).toEqual([["cole", 19], ["garcia", 1111]]);
    // The upload to keep: the file's skill rows with who each was saved to, the rest beside them.
    expect(keep.fileName).toBe("consensus-big-board-2027-20261127.csv");
    expect(keep.rows).toEqual([
      { rank: 19, name: "Cam Coleman", position: "WR", school: "Texas", id: "cole" },
      { rank: 279, name: "Gio Lopez", position: "QB", school: "Wake Forest" },
      { rank: 1111, name: "Jake Garcia", position: "QB", school: "Michigan", id: "garcia" },
      { rank: 211, name: "Luke Lindenmeyer", position: "TE", school: "Nebraska" },
    ]);
    expect(keep.otherRows).toEqual([{ rank: 3, name: "Colin Simmons", position: "EDGE", school: "Texas" }]);
    expect(await screen.findByRole("status")).toHaveProperty("textContent", "Saved the 2027 consensus: 2 ranked (Dynasty+ projects their picks), 1 not on it. Upload kept.");
  });

  it("says when the upload wasn't kept, or took the place of the same file", async () => {
    renderPanel(vi.fn(async (): Promise<ConsensusSaveResult> => ({ ...SAVED, kept: false })));
    await upload();
    fireEvent.click(screen.getByRole("button", { name: /Save the 2027 consensus/ }));
    expect((await screen.findByRole("status")).textContent).toMatch(/Not kept for Rising \/ Falling: migration 139 isn't applied\.$/);
    cleanup();
    renderPanel(vi.fn(async (): Promise<ConsensusSaveResult> => ({ ...SAVED, replaced: true })));
    await upload();
    fireEvent.click(screen.getByRole("button", { name: /Save the 2027 consensus/ }));
    expect((await screen.findByRole("status")).textContent).toMatch(/The same file as the last upload: it took that copy's place in the history\.$/);
  });

  it("says why a save failed and keeps the review", async () => {
    renderPanel(vi.fn(async (): Promise<ConsensusSaveResult> => ({ error: "Couldn't save: is migration 109 applied? Nothing changed." })));
    await upload();
    fireEvent.click(screen.getByRole("button", { name: /Save the 2027 consensus/ }));
    expect((await screen.findByRole("alert")).textContent).toBe("Couldn't save: is migration 109 applied? Nothing changed.");
    expect(screen.getByText(/players read/)).toBeTruthy();
  });

  it("refuses a file without the columns", async () => {
    renderPanel();
    fireEvent.change(screen.getByLabelText("Consensus big board CSV"), { target: { files: [new File(["a,b\n1,2"], "x.csv")] } });
    expect((await screen.findByRole("alert")).textContent).toMatch(/Rank, Player Name, Position, College/);
  });

  // ── W1: the kept uploads ────────────────────────────────────────────────
  const NOV5 = "2026-11-05T18:00:00.000Z";
  const NOV27 = "2026-11-27T18:00:00.000Z";
  const DEC12 = "2026-12-12T18:00:00.000Z";
  const stamped = (id: string, name: string, position: string, school: string, rank: number | null) =>
    prospect(id, name, position, school, { consensus_class: 2027, consensus_at: DEC12, consensus_rank: rank });
  const kept = (id: string, at: string, ranks: Record<string, number | null>, rows: ConsensusUploadRow[] | null): ConsensusUpload =>
    ({ id, classYear: 2027, at, fileName: rows ? `${id}.csv` : null, ranks: new Map(Object.entries(ranks)), rows });
  const BOARD = [
    stamped("riser", "Ryan Wingo", "WR", "Texas", 29),
    stamped("steady", "Nick Marsh", "WR", "Indiana", 33),
    stamped("faller", "Kewan Lacy", "RB", "Ole Miss", 90),
    stamped("gone", "Jake Garcia", "QB", "Furman", null),
  ];
  const UPLOADS = [
    kept("u1", NOV5, { riser: 60, steady: 41, faller: 60, gone: 300 }, null),
    kept("u2", NOV27, { riser: 40, steady: 40, faller: 61, gone: 310 }, [{ rank: 211, name: "Luke Lindenmeyer", position: "TE", school: "Nebraska" }]),
    kept("u3", DEC12, { riser: 29, steady: 33, faller: 90, gone: null }, [
      { rank: 205, name: "Luke Lindenmeyer", position: "TE", school: "Nebraska" },
      { rank: 400, name: "Brand New", position: "RB", school: "Toledo" },
    ]),
  ];
  function renderKept(uploads = UPLOADS, extra: { status?: "loading" | "missing" | "failed" | "ready"; onRemove?: (id: string) => Promise<string | null> } = {}) {
    render(
      <ConsensusPanel prospects={BOARD} years={[2027, 2028]} defaultYear={2027} dynasty={new Map()} weights={DEFAULT_DYNASTY_WEIGHTS}
        onSave={vi.fn(async (): Promise<ConsensusSaveResult> => SAVED)} history={consensusHistory(uploads, BOARD)}
        uploadsStatus={extra.status ?? "ready"} onRemoveUpload={extra.onRemove} onClose={vi.fn()} />,
    );
  }

  it("shows who rose and fell since the last upload, and since the first kept", () => {
    renderKept();
    const rising = screen.getByRole("table", { name: "Rising" });
    expect(within(rising).getByText("Ryan Wingo")).toBeTruthy();
    expect(within(rising).getByText("▲11")).toBeTruthy();
    // What the move is worth to Dynasty+: the capital gained × the Draft slider.
    expect(within(rising).getByText(`+${(DEFAULT_DYNASTY_WEIGHTS.draft * (projectedCapital(29, "WR") - projectedCapital(40, "WR"))).toFixed(2)}`)).toBeTruthy();
    expect(within(rising).queryByText("Nick Marsh")).toBeNull(); // #40 to #33: inside the picks #40 was averaged over
    expect(within(screen.getByRole("table", { name: "Smaller moves up" })).getByText("Nick Marsh")).toBeTruthy();
    expect(within(screen.getByRole("table", { name: "Falling" })).getByText("▼29")).toBeTruthy();
    expect(screen.getByText(/Jake Garcia \(QB, was #310\)/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "the first kept (Nov 5)" }));
    expect(within(screen.getByRole("table", { name: "Rising" })).getByText("▲31")).toBeTruthy();
    // By position.
    fireEvent.click(screen.getByRole("button", { name: "RB" }));
    expect(within(screen.getByRole("region", { name: "Rising and falling" })).queryByText("Ryan Wingo")).toBeNull();
    expect(within(screen.getByRole("table", { name: "Falling" })).getByText("Kewan Lacy")).toBeTruthy();
  });

  it("lists the names on the consensus that aren't on his lists", () => {
    renderKept();
    const list = screen.getByRole("list", { name: "On the consensus, not on your lists" });
    const items = within(list).getAllByRole("listitem").map((li) => li.textContent);
    expect(items).toEqual(["#205 Luke Lindenmeyer (TE, Nebraska)▲6", "#400 Brand New (RB, Toledo)new on the list"]);
  });

  it("waits for a second upload, and says when the names weren't kept", () => {
    renderKept([UPLOADS[0]].map((u) => ({ ...u, at: DEC12 })));
    expect(screen.getByText(/Rising \/ Falling shows once a second upload is saved/)).toBeTruthy();
    expect(screen.getByText(/carried over from before uploads were kept/)).toBeTruthy();
    expect(screen.queryByRole("table", { name: "Rising" })).toBeNull();
  });

  it("says when migration 139 isn't applied", () => {
    renderKept([], { status: "missing" });
    expect(screen.getByText(/Uploads aren't kept yet: apply migration 139/)).toBeTruthy();
  });

  it("removes an upload from the history when asked", async () => {
    const onRemove = vi.fn(async () => null as string | null);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true); // no dialog provider here: the browser's own
    renderKept(UPLOADS, { onRemove });
    fireEvent.click(screen.getByRole("button", { name: "Remove the Nov 27, 2026 upload from the history" }));
    await waitFor(() => expect(onRemove).toHaveBeenCalledWith("u2"));
    expect(confirm.mock.calls[0][0]).toMatch(/The ranks on the board don't change/);
    confirm.mockRestore();
  });
});
