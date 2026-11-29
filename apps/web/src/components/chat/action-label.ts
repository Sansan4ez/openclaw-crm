const knownActions = new Set([
  "search_records", "list_objects", "list_records", "get_record",
  "list_tasks", "get_notes_for_record", "list_lists", "list_list_entries",
  "create_record", "update_record", "delete_record", "create_task", "create_note",
]);

export function actionLabel(name: string, translate: (key: string) => string): string {
  return knownActions.has(name) ? translate(name) : name;
}
