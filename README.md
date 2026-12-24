# HDP BrAPP Web

A browser-only app for quality control and analysis of **high-dimensional phenotypes** (transcriptomics, NIRS, metabolomics) pulled from BrAPI-compatible servers such as [Breedbase](https://breedbase.org), or loaded from files.

Everything runs client-side: data goes straight from the BrAPI server to your browser, and all computation happens in a Web Worker. No backend is needed; the built app is a folder of static files.

## Workflow

1. **Connect** to a BrAPI server with OAuth (Breedbase BrAPP login), a pasted access token, username/password, or public access.
2. **Load data**: choose transcriptomics or NIRS protocol/instance from the server, or upload a CSV/TSV (any data type, including metabolomics).
3. **QC & filtering**: produces the *cleaned matrix* that every tool uses:
   - missing-value filters (per feature / per sample) and imputation (mean, median, half-minimum, zero)
   - transforms: log2(x+1), log10(x+1), log2, CPM + log2 (RNA-seq counts)
   - spectral preprocessing: SNV, Savitzky–Golay 1st/2nd derivative, wavelength window
   - feature filters: min mean, min variance, top-N most variable, keep/drop lists
   - **outlier detection** with three complementary statistics and explicit limits:
     - Hotelling T² on the leading PCs, F-distribution limit
     - Q residual (SPE), Jackson–Mudholkar limit
     - standardized sample connectivity Z.k (WGCNA-style)

     The PCA model is refit robustly without flagged samples. Exclude flagged samples one by one, or automatically.
4. **Analyses**
   - **PCA**: 2-D/3-D scores coloured by any metadata (or cluster/QC flag), scree, loadings (spectral line plot for NIRS, top-feature bars for genes), downloadable tables
   - **MDS**: classical/principal-coordinates MDS with Euclidean, correlation, cosine or Manhattan distance
   - **Heatmap**: sample correlation, or top-N variable features (z-scored), with hierarchical clustering, dendrograms and a metadata annotation strip
   - **Relationship matrix** for phenomic prediction: standardized ZZᵀ/p (Rincent et al. 2018), centered (mean diagonal 1), Breedbase-compatible XXᵀ/p, correlation or cosine. Optionally averaged by germplasm, with an optional ridge. Reports PSD/eigenvalue diagnostics and exports an R-ready TSV.
   - **Clustering**: k-means (k-means++, 10 restarts) or hierarchical clustering (average/complete/single/Ward) on PCA scores or all features. Includes elbow and silhouette diagnostics, dendrogram with cut line, silhouette plot, and composition vs. metadata. Cluster labels become a `cluster` field that other tools can colour by.

Every plot exports SVG (camera icon), and every table exports TSV.

## Getting started

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests (vitest)
npm run build      # static site in dist/
npm run preview    # serve dist/ locally
```

Requires Node 18+. The build uses relative paths (`base: './'`), so `dist/` can be served from any sub-path, e.g. GitHub Pages, an institutional web server, or a static directory on a Breedbase host.

## BrAPI endpoints

Endpoints implemented by Breedbase (`sgn/lib/SGN/Controller/AJAX/BrAPI.pm`, `lib/CXGN/BrAPI/v2/{Transcriptomics,Nirs}.pm`):

| Data type | Endpoints |
|---|---|
| Transcriptomics | `GET /brapi/v2/transcriptomics/protocols`<br>`GET /brapi/v2/transcriptomics/instances?protocolDbId=`<br>`GET /brapi/v2/transcriptomics/matrix?instanceDbId=` (or `protocolDbId=`, optional `studyDbId=`) |
| NIRS | `GET /brapi/v2/nirs/protocols`<br>`GET /brapi/v2/nirs/instances?protocolDbId=`<br>`GET /brapi/v2/nirs/{protocolDbId}/matrix` (optional `studyDbId=`) |
| Metabolomics | none yet: file upload only |

### Matrix format

Matrices are parsed from the BrAPI JSON (`src/data/brapiParse.js`), following the transcriptomics matrix response:

```
result.columnHeaders = [{ geneId, chromosome, functionalAnnotation, positionLeft, positionRight }, ...]   (or plain strings, e.g. wavelengths)
result.data          = [{ observationUnitDbId, observationUnitName, germplasmName, tissueType, ..., row: [...] }, ...]
```

`row[j]` is the value of `columnHeaders[j]`, in the order the server sends. Every other scalar field on a data entry becomes sample metadata. A response with no `columnHeaders`, or rows whose length does not match them, is reported as an error; it is never realigned.

### Breedbase compatibility mode

Current Breedbase releases do not follow that contract yet. For those servers, tick **Breedbase compatibility mode** on the Load data page (remembered per server). `src/data/breedbaseCompat.js` then rewrites the response into the spec shape before parsing:

- **Column order.** Rows are built with Perl `sort keys`, i.e. features in *string* order (`"1000" < "950"`), so headers are put in the same order.
- **NIRS headers.** The NIRS matrix carries no column headers; they are taken from `/nirs/instances`.
- **Interleaved fields.** `device_id` / `comments` (older data: `protocol_id`) stored with each sample's values appear inside the row; they are moved to sample metadata.
- **Field names.** NIRS `tissue_type` becomes `tissueType`.

Turn the mode off for a server once it follows the spec. Independently of the mode, the client handles **auth errors returned as HTTP 200** (`metadata.status[].messageType == "ERROR"`, `result: null`) by checking the status array on every response, and NIRS wavelengths are shown in numeric order.

To add a data type (e.g. once metabolomics BrAPI endpoints exist), add an entry to `src/brapi/modalities.js`. Nothing else is type-specific.

## OAuth setup (Breedbase)

The login button sends the user to:

```
{server}/brapi/authorize?redirect_uri={this app's URL}
```

After login and approval, Breedbase redirects back with `?status=200&access_token=…`. The app reads the token, removes it from the address bar, and keeps it in `sessionStorage` (cleared when the tab closes).

Breedbase only redirects to **registered** clients. Each server's admin must add the deployed app URL (prefix match) to `authorized_clients_JSON` in `sgn_local.conf`, e.g.:

```
authorized_clients_JSON {"https://your-org.github.io/HDP_BrAPP_Web/":"HDP BrAPP"}
```

The exact redirect URI is shown on the Connect page. Until a server registers the app, connect with an access token (on Breedbase, the `sgn_session_id` cookie value works) or username/password (BrAPI `/token` password grant).

## File upload format

CSV or TSV, one row per sample (or tick *transpose* for one row per feature):

```
sample_name,germplasmName,tissue_type,Gene1,Gene2,…
S1,TMEB419,root,12.1,0,…
```

The first column is the sample name. Leading non-numeric columns, or known names like `germplasmName`, `tissue_type`, `study`, `rep`, become sample metadata. Empty cells and `NA` are treated as missing. Numeric column headers (wavelengths) become feature positions.

## Project layout

```
src/
  brapi/        client (fetch, pagination, Breedbase error handling), auth (OAuth/token/password), modalities registry
  data/         Dataset model, BrAPI matrix parsing, CSV/TSV import/export
  analysis/     pure numerical code: linalg, pca, mds, cluster, outliers, qc pipeline, relationship, heatmap
  worker/       Web Worker that caches the raw/cleaned matrix and runs QC + analyses
  state/        React context: session, datasets, QC config, cached results, annotations
  components/   Connect, Data, QC pages; tools/ (PCA, MDS, Heatmap, Relationship, Clustering); common/ widgets
test/           vitest unit tests for parsing, auth helpers and all numerical methods
```

Numerical notes:

- PCA uses the n×n Gram matrix when samples ≤ features (typical for HDP), so a p×p covariance matrix is never formed.
- Hierarchical clustering uses Lance–Williams updates with a nearest-neighbour cache; `ward` matches R's `ward.D2`.
- Tests check results against R/SciPy reference values (F quantiles, Ward heights), PCA/MDS identities and Savitzky–Golay exactness on polynomials.

## Known limitations

- Heatmaps and relationship-matrix eigen-checks are capped at ~2,500 samples/groups; PCA/MDS/clustering are practical up to a few thousand samples.
- Matrices are held in memory as `Float64Array`; very large transcriptomes (e.g. 2,000 samples × 60,000 genes ≈ 1 GB) should be pre-filtered (top-N variance) or loaded per instance/study.
- Breedbase's server-side `HighDimensionalPhenotypesRelationshipMatrix.pm` builds each row by iterating a per-sample hash (`each %{...}`). Perl randomizes hash order per hash, so columns may not align across samples there. This app keys every value by feature ID, so its Breedbase-compatible mode does not share that issue.
