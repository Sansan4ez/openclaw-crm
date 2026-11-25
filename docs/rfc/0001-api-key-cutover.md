# RFC-0001: переход на ограниченные API-ключи

- Новые ключи выпускает только администратор с cookie-сессией. `POST /api/v1/api-keys` требует `name` и явный непустой список `scopes`, например `["crm:read"]`.
- `crm:read` разрешает чтение CRM, `crm:write` — изменение, `workspace:admin` — операции администратора workspace только пока владелец ключа остаётся администратором, `ai:chat` — чат только вместе с `crm:read`. Для изменения CRM через чат дополнительно нужен `crm:write`. Управление ключами и настройка AI недоступны любому bearer-ключу.
- Перед переключением выполните read-only инвентаризацию на защищённой копии БД или в контролируемом сеансе. Запрос возвращает только ID и метку причины (один ключ может иметь несколько меток), не токены, хеши или имена. Отзовите осиротевшие ключи даже если пока не планируете повторные приглашения. Перевыпустите ключи с неизвестным или невалидным списком. По умолчанию старые `[*]` не проходят авторизацию; `ALLOW_LEGACY_WILDCARD_KEYS=true` разрешает их временно по явному решению оператора и в пределах текущей роли, но не включает session-only операции. Предупредите интеграции о `401/403`.

```sql
SELECT k.id, 'no-membership' AS reason FROM api_keys k
WHERE k.revoked_at IS NULL AND NOT EXISTS (
  SELECT 1 FROM workspace_members m WHERE m.workspace_id = k.workspace_id AND m.user_id = k.user_id
)
UNION ALL
SELECT id, 'wildcard' FROM api_keys
WHERE revoked_at IS NULL AND scopes ~ '^\[\s*"\*"\s*\]$'
UNION ALL
SELECT id, 'unrecognized-or-check-format' FROM api_keys
WHERE revoked_at IS NULL AND scopes !~ '^\[\s*"(crm:read|crm:write|workspace:admin|ai:chat|\*)"(\s*,\s*"(crm:read|crm:write|workspace:admin|ai:chat)")*\s*\]$';
```

Для точной классификации используйте тот же разбор JSON и проверку дубликатов, что в `apps/web/src/lib/api-policy.ts`; SQL выше — предварительный список для оператора, а не политика сервера. Не откатывайте проверку членства или scopes для восстановления интеграции. При ошибках перевыпустите ключ с нужными scopes.
