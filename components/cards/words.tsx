import type { FunctionReturnType } from "convex/server";
import type { api } from "@/convex/_generated/api";
import { stanzas } from "@/lib/spark-cards";

export type SparkCard = FunctionReturnType<typeof api.sparkCards.listDeck>["cards"][number];
export type SparkMarks = FunctionReturnType<typeof api.sparkCards.listMarks>[number];

function Line({ text, punch }: { text: string; punch?: string }) {
  const at = punch ? text.indexOf(punch) : -1;
  return <div className="sc-ln">
    {at < 0 || !punch ? text : <>{text.slice(0, at)}<span className="sc-p">{punch}</span>{text.slice(at + punch.length)}</>}
  </div>;
}

/** The card's words: hook, then stanzas of lines with the punch lifted. Same on the wall, in the deck and in the note. */
export function Words({ card }: { card: SparkCard }) {
  return <>
    {card.hook && <h3 className="sc-hook">{card.hook}</h3>}
    <div className="sc-body">
      {stanzas(card).map((lines, stanza) => <div key={stanza} className="sc-st">
        {lines.map((line, index) => <Line key={index} text={line} punch={card.punch} />)}
      </div>)}
    </div>
  </>;
}

export const langOf = (card: SparkCard) => (card.lang === "mixed" ? undefined : card.lang);
export const classes = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(" ");
/** "poster s" → "sc-poster sc-s" */
export const scoped = (names: string) => names.split(" ").map((name) => `sc-${name}`).join(" ");
