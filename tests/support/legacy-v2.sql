-- Synthetic duplicate capture and subsequent edit recorded with bbfd4c8.
-- The v1 fixture already contains two older receipts and a separate resource.
ALTER TABLE resources ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE resources ADD COLUMN note TEXT NOT NULL DEFAULT '';
ALTER TABLE resources ADD COLUMN source_name TEXT NOT NULL DEFAULT '';
ALTER TABLE resources ADD COLUMN source_url TEXT NOT NULL DEFAULT '';
ALTER TABLE resources ADD COLUMN title_v INTEGER NOT NULL DEFAULT 1;
ALTER TABLE resources ADD COLUMN url_v INTEGER NOT NULL DEFAULT 1;
ALTER TABLE resources ADD COLUMN description_v INTEGER NOT NULL DEFAULT 1;
ALTER TABLE resources ADD COLUMN note_v INTEGER NOT NULL DEFAULT 1;
ALTER TABLE resources ADD COLUMN source_name_v INTEGER NOT NULL DEFAULT 1;
ALTER TABLE resources ADD COLUMN source_url_v INTEGER NOT NULL DEFAULT 1;
PRAGMA user_version=2;

INSERT INTO resources(id,url,title,created,version,address_key,url_v,note,note_v)
VALUES ('00000000-0000-4000-8000-000000000002','https://sail.example/old#new','Old',
        '2026-12-18T10:00:00Z',2,'https://sail.example/old#new',2,'from v2',2);
INSERT INTO receipts VALUES (
    '00000000-0000-4000-8000-000000000003',
    X'AFBBEC02E226FE1ADF82F197003346074962DA5DAE422226DE7FFA231AB9CCA1',
    '{"Op":"00000000-0000-4000-8000-000000000003","Item":{"Id":"00000000-0000-4000-8000-000000000002","Url":"https://sail.example/old","Title":"Old","Created":"2026-12-18T10:00:00Z","Version":1,"Description":"","Note":"","SourceName":"","SourceUrl":"","Versions":{"title":1,"url":1,"description":1,"note":1,"sourceName":1,"sourceUrl":1}},"Changed":0}'
), (
    '00000000-0000-4000-8000-000000000004',
    X'014F2A54C9309CED5BF294122E7293226ECF2CFDCF53804687683F6800E2EA6897',
    '{"Op":"00000000-0000-4000-8000-000000000004","Command":{"Op":"00000000-0000-4000-8000-000000000004","Id":"00000000-0000-4000-8000-000000000002","Versions":{"note":1,"url":1},"Values":{"note":"from v2","url":"https://sail.example/old#new"}},"Item":{"Id":"00000000-0000-4000-8000-000000000002","Url":"https://sail.example/old#new","Title":"Old","Created":"2026-12-18T10:00:00Z","Version":2,"Description":"","Note":"from v2","SourceName":"","SourceUrl":"","Versions":{"title":1,"url":2,"description":1,"note":2,"sourceName":1,"sourceUrl":1}},"Changed":2}'
);

-- Legacy address spelling and comparison key must not be reconstructed.
INSERT INTO resources(id,url,title,created,version,address_key)
VALUES ('00000000-0000-4000-8000-000000000005','https://old.example/a'||char(65279)||'b',
        '旧记录','2026-12-17T10:00:00Z',1,'https://old.example/legacy-key');
