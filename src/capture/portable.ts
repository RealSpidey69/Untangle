import { zipSync, unzipSync, strToU8, strFromU8 } from "fflate";
import { parseBoard, boardText, type Board } from "../model";
export type PortableImage = { itemId: string; mime: string; bytes: Uint8Array };
const allowed = ["image/png", "image/jpeg", "image/webp"];
export function writePortable(board: Board, images: PortableImage[]) {
  const graph = strToU8(boardText(board));
  if (graph.length > 10_000_000 || images.length > 25)
    throw new Error("Portable backup exceeds its limits.");
  const ids = new Set(board.nodes.map((n) => n.id));
  if (
    images.some(
      (image) =>
        !ids.has(image.itemId) ||
        !allowed.includes(image.mime) ||
        !image.bytes.length ||
        image.bytes.length > 2097152,
    )
  )
    throw new Error("Invalid archive image.");
  const entries: Record<string, Uint8Array> = { "board.json": graph };
  const manifest = {
    format: "untangle-portable",
    version: 1,
    images: images.map((image, index) => {
      const file = `images/${index}.bin`;
      entries[file] = image.bytes;
      return { itemId: image.itemId, mime: image.mime, file };
    }),
  };
  entries["manifest.json"] = strToU8(JSON.stringify(manifest));
  return zipSync(entries, { level: 1 });
}
export function readPortable(bytes: Uint8Array) {
  if (bytes.length > 65_000_000) throw new Error("Archive exceeds 65 MB.");
  let total = 0;
  let count = 0;
  const files = unzipSync(bytes, {
    filter: (file) => {
      total += file.originalSize;
      count++;
      if (file.originalSize > 10_000_000 || total > 65_000_000 || count > 27)
        throw new Error("Archive expands beyond the import limits.");
      return true;
    },
  });
  if (!files["manifest.json"] || !files["board.json"])
    throw new Error("Archive is missing its manifest or board.");
  const manifest = JSON.parse(strFromU8(files["manifest.json"]));
  const board = parseBoard(strFromU8(files["board.json"]));
  if (
    manifest.format !== "untangle-portable" ||
    manifest.version !== 1 ||
    !Array.isArray(manifest.images) ||
    manifest.images.length > 25
  )
    throw new Error("Unsupported portable archive.");
  const ids = new Set(board.nodes.map((n) => n.id));
  const attached = new Set<string>();
  const images: PortableImage[] = manifest.images.map(
    (image: { itemId: string; mime: string; file: string }) => {
      if (
        !image ||
        !ids.has(image.itemId) ||
        attached.has(image.itemId) ||
        !allowed.includes(image.mime) ||
        typeof image.file !== "string" ||
        !/^images\/\d+\.bin$/.test(image.file) ||
        !files[image.file] ||
        files[image.file].length > 2 * 1024 * 1024
      )
        throw new Error("Invalid archive image.");
      attached.add(image.itemId);
      return {
        itemId: image.itemId,
        mime: image.mime,
        bytes: files[image.file],
      };
    },
  );
  return { board, images };
}
