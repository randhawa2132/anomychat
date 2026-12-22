// Photos are made smaller before sending, which also removes the place and camera details stored in them.
const longestSide = 2560;

/** The photo to send, or null when this type is sent as it is. */
export async function preparePhoto(file: File): Promise<File | null> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) return null;
  const picture = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, longestSide / Math.max(picture.width, picture.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(picture.width * scale));
  canvas.height = Math.max(1, Math.round(picture.height * scale));
  canvas.getContext("2d")!.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  // PNG keeps screenshots sharp and see-through parts intact.
  const type = file.type === "image/png" ? "image/png" : "image/jpeg";
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.85));
  if (!blob) throw new Error("This photo could not be prepared. Send it as an original file instead.");
  return new File([blob], file.name.replace(/\.[^.]*$/, "") + (type === "image/png" ? ".png" : ".jpg"), { type });
}
