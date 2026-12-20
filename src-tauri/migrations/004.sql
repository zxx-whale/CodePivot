ALTER TABLE resources ADD COLUMN website_order INTEGER;
WITH websites AS (
    SELECT id, ROW_NUMBER() OVER (
        ORDER BY COALESCE(json_extract(payload, '$.sortOrder'), 0),
                 COALESCE(json_extract(payload, '$.createdAt'), 0) DESC, id DESC
    ) AS position
    FROM resources WHERE json_extract(payload, '$.kind') = 'web'
)
UPDATE resources SET website_order = (
    SELECT position FROM websites WHERE websites.id = resources.id
) WHERE id IN (SELECT id FROM websites);
CREATE UNIQUE INDEX website_order_unique ON resources(website_order)
    WHERE website_order IS NOT NULL;
PRAGMA user_version=4;
