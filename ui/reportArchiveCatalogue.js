// Only these two separately reviewed previously published legacy issues.
// Source publication evidence is independent of the body; neither the live
// response, restored cache nor a URL can append to this list.
export const reportArchiveCatalogue=Object.freeze([
  {
    "day": "2026-12-16",
    "issued": "2026-12-16T02:11:53.536Z",
    "hash": "23838133cbf2e463ecfbfd7c5909d30e5f6c6f26478a1e3b33c8eafd00c964b9",
    "payloadSha256": "2a02bfc011612d6ea354947aa0a4180b2f22167ba050b1d45bcf9aef8cf91c9e",
    "bytes": 14547,
    "source": 49699302055,
    "quotes": {
      "btc": [
        "2026-12-16",
        "a535a0c003851b9cfe26f93c6f7f5d0baf10dd837068e8a5d255cd214663f29a"
      ],
      "eth": [
        "2026-12-16",
        "a8c1af2aa102a89dd8ef317ea5d096aaa457aac4cf1de27248108210c69af2bd"
      ],
      "nasdaq": [
        "2026-12-15",
        "fb2f2685da800f08c26eb0a711038436ada48c57bd13d16eda5835394e7bf46c"
      ],
      "spx": [
        "2026-12-15",
        "a6407b487f30d3958448c82b19a36100c58b97f84ad5ee3d2a1f1ebf002ac409"
      ],
      "gold": [
        "2026-12-16",
        "726bd8a10a9c3007300478040dd5b3a84ba8b9b0e7d22b421a132e28abdfca5e"
      ],
      "usd": [
        "2026-12-16",
        "63b5bb52cd654774abdf2bab4e7a9572952f250bf90d01f4b288decabdadea0a"
      ],
      "us10y": [
        "2026-12-15",
        "bb926680f6b1d11d6beed059cb336b76a01b299163d81816de46bf2967b1e8d6"
      ],
      "vix": [
        "2026-12-15",
        "0a3e384e0645cdf33c7bc2967da7eecfc71db13a2e962fd34455a61e4eeb6cba"
      ]
    }
  },
  {
    "day": "2026-12-16",
    "issued": "2026-12-16T02:26:53.307Z",
    "hash": "cbcb02de1aeaa7e9e067c38f7d6621b44532bad1dcf3c41f02e54dcad23db218",
    "payloadSha256": "18aae8adc2f63950d4e5817ac7ef5f33fce3c8113614aa47c195fd340dd048aa",
    "bytes": 14547,
    "source": 49701538574,
    "quotes": {
      "btc": [
        "2026-12-16",
        "289777eebbfbffdc55cfb9c74ec8485fe6bfc06b887e91e6459b7f41a2a3a079"
      ],
      "eth": [
        "2026-12-16",
        "7d246442232707fb5a734756277c51a209ea15b98fd851fb94b7ec21960b616c"
      ],
      "nasdaq": [
        "2026-12-15",
        "34c7ff19224d5ae2ed067305a52e14f846b09481b9a9af2726a5bc363c7b1854"
      ],
      "spx": [
        "2026-12-15",
        "0f4d669d17bc309ce0b2487a801ecece4ba4130065b9bfe98a6a7ffd9d801fdc"
      ],
      "gold": [
        "2026-12-16",
        "e473c0202cc164e587ed9456e012619c5c9d4e33b5e1c75ecfc0f553f3a4c143"
      ],
      "usd": [
        "2026-12-16",
        "93ee79ff8c9754ad081b6df15075afbdbd04856c5055d6c92c2c2577381dae8d"
      ],
      "us10y": [
        "2026-12-15",
        "2625ac8a19a911ba2101b2789e36ab5226fcf0bdee521c14453036ecd9f84171"
      ],
      "vix": [
        "2026-12-15",
        "3a6edd90e5b63fe22a792df5382c80de3f82d1e6982778cec42b58361d28dc02"
      ]
    }
  }
].map(e=>Object.freeze({...e,quotes:Object.freeze(Object.fromEntries(Object.entries(e.quotes).map(([k,v])=>[k,Object.freeze(v)])))})))

export const fixedReportArchiveId='tidal-report-archive'
export const fixedReportTag=hash=>'tidal-fixed-report-'+hash
