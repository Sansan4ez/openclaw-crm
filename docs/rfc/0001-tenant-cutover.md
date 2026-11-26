# RFC-0001: изоляция данных и переключение подтверждений

1. На время переключения остановите старые экземпляры, включая активные потоки чата и обработчики подтверждений. Сделайте защищённую резервную копию. Примените миграции до включения новых обработчиков. `0005_tool_decisions` помечает старые ожидающие вызовы как `expired`, не переносит их в новую таблицу и не исполняет. Пользователь должен отправить запрос заново.
2. `0004_add_tasks_workspace_id` теперь зарегистрирована в журнале и не назначает старые задачи произвольному workspace. Если миграция блокируется задачами без определённого владельца, остановитесь: сопоставьте их с проверенными сведениями владельца и изолируйте неподтверждённые записи в отдельной защищённой копии по утверждённой процедуре. Не назначайте задачи первому workspace. Если прежний SQL уже запускался вручную, дополнительно перепроверьте назначенных владельцев задач, включая задачи без связанных записей.
3. Перед открытием доступа соберите read-only отчёт. Запросы возвращают ID, не тексты CRM. Сверьте каждую связь с владельцем, не исправляйте автоматически. Проверяйте отсечённые связи и число `401/403/409` на тестовом развёртывании; не логируйте аргументы, результаты, историю или секреты.

```sql
SELECT v.id AS value_id, v.record_id, v.referenced_record_id
FROM record_values v
JOIN records source ON source.id = v.record_id
JOIN objects source_object ON source_object.id = source.object_id
LEFT JOIN records target ON target.id = v.referenced_record_id
LEFT JOIN objects target_object ON target_object.id = target.object_id
WHERE v.referenced_record_id IS NOT NULL
  AND target_object.workspace_id IS DISTINCT FROM source_object.workspace_id;

SELECT e.id AS entry_id, e.list_id, e.record_id
FROM list_entries e JOIN lists l ON l.id = e.list_id
JOIN records r ON r.id = e.record_id
WHERE r.object_id <> l.object_id;

SELECT v.id AS value_id, v.entry_id, v.list_attribute_id
FROM list_entry_values v JOIN list_entries e ON e.id = v.entry_id
JOIN list_attributes a ON a.id = v.list_attribute_id
WHERE a.list_id <> e.list_id;

SELECT tr.task_id, tr.record_id FROM task_records tr
JOIN tasks t ON t.id = tr.task_id JOIN records r ON r.id = tr.record_id
JOIN objects o ON o.id = r.object_id WHERE o.workspace_id <> t.workspace_id;

SELECT a.task_id, a.user_id FROM task_assignees a JOIN tasks t ON t.id = a.task_id
WHERE NOT EXISTS (SELECT 1 FROM workspace_members m WHERE m.user_id = a.user_id AND m.workspace_id = t.workspace_id);
```

Если нужен откат, остановите затронутые маршруты и исправляйте вперёд; не включайте старые обработчики подтверждений. До запуска с реальными данными завершите операторский этап 0, проверку ротации, сетевую проверку браузера и матрицу выпуска RFC.
