export const MAX_ZOOM = 4;
export const DEFAULT_POSITION = "50% 50%";

const POSITION = /^(100|\d{1,2})% (100|\d{1,2})%$/;

export interface ImageView {
  imagePosition?: string;
  imageZoom?: number;
  showWholeImage?: boolean;
}

/** Only two percentages are accepted: this value ends up inside the card's HTML. */
export function safePosition(value: unknown): string {
  return typeof value === "string" && POSITION.test(value) ? value : DEFAULT_POSITION;
}

/** Horizontal and vertical percentages of a position. */
export function positionParts(value: string): [number, number] {
  const [x, y] = safePosition(value).split(" ").map((part) => parseInt(part, 10));
  return [x, y];
}

/** Zoom above 1 and up to MAX_ZOOM; anything else means "not zoomed". */
export function safeZoom(value: unknown): number | undefined {
  return typeof value === "number" && value > 1 ? Math.min(value, MAX_ZOOM) : undefined;
}

/** Inline CSS for a profile image. Cropping only changes how it is shown, never the image itself. */
export function imageStyle(view: ImageView): string {
  if (view.showWholeImage) return "object-fit: contain;";
  const position = safePosition(view.imagePosition);
  const zoom = safeZoom(view.imageZoom);
  const style = `object-fit: cover; object-position: ${position};`;
  return zoom ? `${style} transform-origin: ${position}; transform: scale(${zoom});` : style;
}
