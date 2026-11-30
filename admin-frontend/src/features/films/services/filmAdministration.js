export function readFilm(row) {
  if (
    !row ||
    !Number.isInteger(row.id) ||
    row.id < 1 ||
    typeof row.title !== "string" ||
    !(row.description === null || typeof row.description === "string") ||
    !(
      row.runtime_minutes === null ||
      (Number.isInteger(row.runtime_minutes) && row.runtime_minutes > 0)
    ) ||
    !Number.isInteger(row.version) ||
    row.version < 1
  )
    throw Error("Invalid film response");
  return row;
}
export function filmDraftInput(draft, allowMissing = false) {
  const title = draft.title.trim(),
    description = draft.description;
  if (!title || [...title].length > 255 || title.includes("\0"))
    throw Error("Enter a title of 1–255 characters.");
  if (description.length > 20000 || description.includes("\0"))
    throw Error("Description must be text of at most 20,000 characters.");
  const raw = draft.runtime.trim();
  if (allowMissing && raw === "")
    return { title, description, runtimeMinutes: null };
  if (
    !/^[1-9]\d*$/.test(raw) ||
    !Number.isInteger(Number(raw)) ||
    Number(raw) > 2147483647
  )
    throw Error("Runtime must be a positive whole number of minutes.");
  return { title, description, runtimeMinutes: Number(raw) };
}
