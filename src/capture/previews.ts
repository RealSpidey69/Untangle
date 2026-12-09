import { useEffect, useState, useCallback } from "react";
import { supabase, type CloudConnection } from "../cloud/client";
import type { PortableImage } from "./portable";
export type PreviewAsset = {
  id: string;
  workspace_id: string;
  item_id: string;
  path: string;
  state: "pending" | "ready";
  url?: string;
};
const bucket = "untangle-previews";
export async function validateImage(file: Blob) {
  if (
    !["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
    !file.size ||
    file.size > 2097152
  )
    throw new Error("Choose a PNG, JPEG or WebP image up to 2 MiB.");
  let image: ImageBitmap;
  try {
    image = await createImageBitmap(file);
  } catch {
    throw new Error("This file is not a readable image.");
  }
  const valid = image.width <= 4096 && image.height <= 4096;
  image.close();
  if (!valid) throw new Error("Image dimensions must be at most 4096 × 4096.");
}
export function usePreviews(cloud?: CloudConnection) {
  const [assets, setAssets] = useState<PreviewAsset[]>([]);
  const [error, setError] = useState("");
  const workspaceId = cloud?.snapshot.workspaceId;
  const refresh = useCallback(async () => {
    if (!supabase || !workspaceId) return;
    const { data, error } = await supabase
      .from("preview_assets")
      .select("id,workspace_id,item_id,path,state")
      .eq("workspace_id", workspaceId);
    if (error)
      throw new Error(
        "Preview storage is unavailable. Apply the Phase 4 migration to enable it.",
      );
    const resolved = await Promise.all(
      (data as PreviewAsset[]).map(async (asset) => {
        if (asset.state !== "ready") return asset;
        const signed = await supabase!.storage
          .from(bucket)
          .createSignedUrl(asset.path, 600);
        return { ...asset, url: signed.data?.signedUrl };
      }),
    );
    setAssets(resolved);
    setError("");
  }, [workspaceId]);
  useEffect(() => {
    let alive = true;
    const update = () => {
      void refresh().catch((e) => {
        if (alive) setError(e.message);
      });
    };
    update();
    const timer = setInterval(update, 60000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [refresh]);
  async function remove(asset: PreviewAsset) {
    if (!supabase) throw new Error("Sign in to manage previews.");
    const deleted = await supabase.storage.from(bucket).remove([asset.path]);
    if (deleted.error) throw deleted.error;
    const released = await supabase.rpc("release_preview", {
      p_asset: asset.id,
    });
    if (released.error) throw released.error;
    setAssets((previous) => previous.filter((item) => item.id !== asset.id));
    await refresh().catch((error) => setError(error.message));
  }
  async function upload(itemId: string, file: Blob) {
    if (!supabase || !workspaceId)
      throw new Error("Sign in to upload a private preview.");
    await validateImage(file);
    const reservation = await supabase.rpc("reserve_preview", {
      p_workspace: workspaceId,
      p_item: itemId,
    });
    if (reservation.error) throw reservation.error;
    const asset = reservation.data as PreviewAsset;
    try {
      const sent = await supabase.storage
        .from(bucket)
        .upload(asset.path, file, { contentType: file.type, upsert: false });
      if (sent.error) throw sent.error;
      const done = await supabase.rpc("complete_preview", {
        p_asset: asset.id,
      });
      if (done.error) throw done.error;
    } catch (error) {
      try {
        await remove(asset);
      } catch {
        /* Keep failed reservations visible and charged until cleanup succeeds. */
      }
      await refresh().catch(() => {});
      throw error;
    }
    setAssets((previous) => [
      ...previous.filter((item) => item.id !== asset.id),
      { ...asset, state: "ready" },
    ]);
    await refresh().catch((error) => setError(error.message));
  }
  async function downloadImages(
    itemIds: Set<string>,
  ): Promise<PortableImage[]> {
    if (!supabase) return [];
    // Refresh inventory before export; never silently omit ready images when storage is unavailable.
    const list = await supabase
      .from("preview_assets")
      .select("id,workspace_id,item_id,path,state")
      .eq("workspace_id", workspaceId!);
    if (list.error) throw list.error;
    const images: PortableImage[] = [];
    for (const asset of list.data as PreviewAsset[]) {
      if (asset.state !== "ready" || !itemIds.has(asset.item_id)) continue;
      const result = await supabase.storage.from(bucket).download(asset.path);
      if (result.error) throw result.error;
      images.push({
        itemId: asset.item_id,
        mime: result.data.type,
        bytes: new Uint8Array(await result.data.arrayBuffer()),
      });
    }
    return images;
  }
  return { assets, error, refresh, upload, remove, downloadImages };
}
