CREATE TABLE studio_notes (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    source text NOT NULL CHECK (source IN ('event','chat')),
    category text NOT NULL CHECK (category IN ('character','news','other')),
    body text NOT NULL CHECK (length(body) BETWEEN 1 AND 1600),
    happened_on date NOT NULL,
    approved boolean NOT NULL DEFAULT false
);
CREATE INDEX studio_notes_selection ON studio_notes(category, happened_on DESC, id DESC) WHERE approved;
CREATE TABLE studio_photos (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    label text NOT NULL CHECK (length(label) BETWEEN 1 AND 80),
    image bytea NOT NULL,
    selected boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX studio_single_reference ON studio_photos(selected) WHERE selected;
