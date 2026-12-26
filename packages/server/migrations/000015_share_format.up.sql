ALTER TABLE shares ADD COLUMN format text NOT NULL DEFAULT 'markdown'
    CHECK (format IN ('markdown', 'html')),
    ADD CONSTRAINT html_no_instant_view CHECK (format <> 'html' OR NOT telegram_instant_view);
