# Mozilla PDF.js

Pagefolio uses the unmodified legacy modules from [pdfjs-dist 6.5.438](https://www.npmjs.com/package/pdfjs-dist/v/6.5.438) under the [Apache License 2.0](LICENSE). The reader and worker are loaded locally on demand. To update both together, fetch the pinned package with `npm pack pdfjs-dist@6.5.438 --ignore-scripts` and copy the files below from the tarball.

| Tarball entry | SHA-256 |
| --- | --- |
| `package/legacy/build/pdf.min.mjs` | `522ad2c83bc8a0010e7f0cc60d0892b77c8d2bf2c9702dc12288311d94270f42` |
| `package/legacy/build/pdf.worker.min.mjs` | `b4c8353ded0d88d2e2009574a29eb4e0c3ff7e942ecdf51ef5f71566a9667f31` |
| `package/LICENSE` | `0d542e0c8804e39aa7f37eb00da5a762149dc682d7829451287e11b938e94594` |
