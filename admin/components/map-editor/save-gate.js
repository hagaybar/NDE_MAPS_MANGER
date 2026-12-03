/**
 * #84: rows the librarian added or changed in this session that still lack a
 * call-number range ("From" or "To" empty). Saving one writes a row Primo can
 * never match, so the Map Editor refuses the save until it is filled in.
 * Rows nobody touched are not judged here (the CSV Editor's save gate and the
 * server's bundle invariant cover the whole file).
 *
 * @param {Object[]} rows  shelfState.materialize() — rows tagged with `id`
 * @param {Map<string,{type:string}>} pending  shelfState.pendingEdits()
 * @returns {Object[]} the incomplete touched rows
 */
export function incompleteTouchedRows(rows, pending) {
  const blank = (v) => !String(v ?? '').trim();
  return rows.filter(r => {
    const e = pending.get(r.id);
    return e && e.type !== 'delete' && (blank(r.rangeStart) || blank(r.rangeEnd));
  });
}
