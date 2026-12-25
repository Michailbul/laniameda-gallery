import { reviewFontClass } from "@/components/review/fonts";
import "@/components/review/review.css";

// The page's outline, sent before anything is read, so a click on Director
// review answers at once.
export default function ReviewLoading() {
  return (
    <div className={reviewFontClass}>
      <div className="rv rv-opening" data-theme="board" aria-busy="true" aria-label="Opening the review">
        <div className="rv-opening-bar" />
        <div className="rv-opening-bar rv-opening-line" />
        <div className="rv-opening-grid">
          {Array.from({ length: 36 }, (_, index) => <span key={index} />)}
        </div>
      </div>
    </div>
  );
}
