import { useState } from "react";
import { useMutation, useQuery } from "@apollo/client";
import { ADD_DOCUMENT, DELETE_DOCUMENT, GET_DOCUMENTS } from "../queries";
import { MAX_DOC_CHARS } from "../lib";

export default function DocumentsPanel({ orgId, userId, canEdit }) {
  const { data, refetch } = useQuery(GET_DOCUMENTS, {
    variables: { org_id: orgId },
  });
  const [addDocument, { loading, error }] = useMutation(ADD_DOCUMENT);
  const [deleteDocument, { error: deleteError }] = useMutation(DELETE_DOCUMENT);
  const [name, setName] = useState("");
  const [content, setContent] = useState("");
  const [fileError, setFileError] = useState(null);

  const handleFile = async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    setFileError(null);
    if (!/\.(txt|md|csv|json)$/i.test(file.name)) {
      setFileError("Only .txt, .md, .csv or .json files are supported.");
      return;
    }
    const text = await file.text();
    if (text.length > MAX_DOC_CHARS) {
      setFileError(`File is too large (max ${MAX_DOC_CHARS.toLocaleString()} characters).`);
      return;
    }
    setName(file.name);
    setContent(text);
  };

  const handleSave = async () => {
    if (!name.trim() || !content.trim()) return;
    if (content.length > MAX_DOC_CHARS) {
      setFileError(`Text is too long (max ${MAX_DOC_CHARS.toLocaleString()} characters).`);
      return;
    }
    setFileError(null);
    try {
      await addDocument({
        variables: { org_id: orgId, name: name.trim(), content, created_by: userId },
      });
    } catch {
      return;
    }
    setName("");
    setContent("");
    refetch();
  };

  const handleDelete = async (id) => {
    try {
      await deleteDocument({ variables: { id } });
      refetch();
    } catch {
      // the message is shown below through deleteError
    }
  };

  const documents = data?.documents || [];

  return (
    <section className="card">
      <h3>Documents</h3>
      <p className="muted small">
        Text that <code>rag_query</code> steps search when answering questions.
      </p>

      {data && documents.length === 0 && (
        <p className="muted">No documents uploaded yet.</p>
      )}
      {documents.map((d) => (
        <div key={d.id} className="row between list-row">
          <span>
            {d.name} <span className="muted small">· {d.char_count.toLocaleString()} chars</span>
            <br />
            <code className="small">{d.id}</code>
          </span>
          {canEdit && (
            <button className="btn small danger" onClick={() => handleDelete(d.id)}>
              Delete
            </button>
          )}
        </div>
      ))}

      {canEdit && (
        <div className="stack">
          <input type="file" accept=".txt,.md,.csv,.json" onChange={handleFile} />
          <input
            placeholder="Document name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <textarea
            placeholder="…or paste text here"
            value={content}
            rows={4}
            onChange={(e) => setContent(e.target.value)}
          />
          <button
            className="btn primary"
            onClick={handleSave}
            disabled={loading || !name.trim() || !content.trim()}
          >
            {loading ? "Saving…" : "Save document"}
          </button>
        </div>
      )}
      {(fileError || error || deleteError) && (
        <p className="error">{fileError || (error || deleteError).message}</p>
      )}
    </section>
  );
}
