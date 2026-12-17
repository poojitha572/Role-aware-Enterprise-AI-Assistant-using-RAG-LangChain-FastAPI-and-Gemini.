"""ChromaDB retrieval with local Hugging Face all-MiniLM-L6-v2 ONNX embeddings.
Node supplies only the current user's already-authorized documents.
"""
import hashlib
import os
import re
from pathlib import Path
from threading import Lock

import chromadb
import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

ROOT = Path(__file__).resolve().parent
DATA = Path(os.environ.get("DATA_DIR", ROOT / "data"))
CHROMA_DIR = DATA / "chroma"
MODEL = ROOT / "model"
CHROMA_DIR.mkdir(parents=True, exist_ok=True)

tokenizer = Tokenizer.from_file(str(MODEL / "tokenizer.json"))
tokenizer.enable_padding()
tokenizer.enable_truncation(max_length=256)
splitter = Tokenizer.from_file(str(MODEL / "tokenizer.json"))
splitter.enable_truncation(max_length=192, stride=32)
options = ort.SessionOptions()
options.intra_op_num_threads = 2
encoder = ort.InferenceSession(str(MODEL / "model_quint8_avx2.onnx"), options,
                               providers=["CPUExecutionProvider"])
client = chromadb.PersistentClient(path=str(CHROMA_DIR))
lock = Lock()


def embed(texts):
    vectors = []
    for start in range(0, len(texts), 16):
        batch = tokenizer.encode_batch(texts[start:start + 16])
        ids = np.asarray([item.ids for item in batch], dtype=np.int64)
        mask = np.asarray([item.attention_mask for item in batch], dtype=np.int64)
        inputs = dict(input_ids=ids, attention_mask=mask, token_type_ids=np.zeros_like(ids))
        hidden = encoder.run(None, inputs)[0]
        pooled = (hidden * mask[:, :, None]).sum(axis=1) / np.maximum(mask.sum(axis=1, keepdims=True), 1)
        vectors.extend(row.astype(np.float32).tolist() for row in pooled)
    return vectors


def passages(doc):
    encoded = splitter.encode(doc.content, add_special_tokens=False)
    for part in [encoded, *encoded.overflowing]:
        offsets = [span for span in part.offsets if span[1] > span[0]]
        if offsets:
            yield doc.content[offsets[0][0]:offsets[-1][1]]


def collection_for(workspace):
    # Separate collection per tenant/workspace; no cross-tenant queries.
    name = "ws_" + hashlib.sha256(workspace.encode()).hexdigest()[:32]
    return client.get_or_create_collection(name=name, metadata={"hnsw:space": "cosine"})


def search_vectors(question):
    with lock:
        collection = collection_for(question.workspace)
        allowed_ids = [doc.id for doc in question.docs]
        # Purge vectors for documents deleted from this tenant's live corpus.
        live_ids = set(question.live_ids)
        cached = collection.get(include=["metadatas"])
        stale_ids = [row_id for row_id, meta in zip(cached.get("ids") or [], cached.get("metadatas") or [])
                     if meta.get("doc_id") not in live_ids]
        if stale_ids:
            collection.delete(ids=stale_ids)
        lookup = {}
        for doc in question.docs:
            parts = list(passages(doc))
            lookup[doc.id] = parts
            revision = hashlib.sha256(("minilm-v1\\0" + doc.title + "\\0" + doc.content).encode()).hexdigest()
            existing = collection.get(where={"doc_id": doc.id}, include=["metadatas"])
            metas = existing.get("metadatas") or []
            if metas and all(m.get("revision") == revision for m in metas) and len(metas) == len(parts):
                continue
            if existing.get("ids"):
                collection.delete(ids=existing["ids"])
            if not parts:
                continue
            ids = [f"{doc.id}:{i}" for i in range(len(parts))]
            collection.upsert(
                ids=ids,
                embeddings=embed([doc.title + "\\n" + part for part in parts]),
                metadatas=[{"doc_id": doc.id, "revision": revision, "position": i,
                            "title": doc.title, "dept": doc.dept} for i in range(len(parts))]
            )

        if not allowed_ids or collection.count() == 0:
            return {}
        result = collection.query(
            query_embeddings=embed([question.q]),
            n_results=min(40, max(1, collection.count())),
            where={"doc_id": {"$in": allowed_ids}},
            include=["metadatas", "distances"]
        )
        best = {}
        ids = (result.get("ids") or [[]])[0]
        metas = (result.get("metadatas") or [[]])[0]
        distances = (result.get("distances") or [[]])[0]
        for meta, distance in zip(metas, distances):
            doc_id = meta["doc_id"]
            position = int(meta["position"])
            passage = lookup.get(doc_id, [])[position] if position < len(lookup.get(doc_id, [])) else ""
            similarity = 1.0 - float(distance)
            if passage and (doc_id not in best or similarity > best[doc_id][0]):
                best[doc_id] = (similarity, passage)
        return best
