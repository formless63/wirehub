# Changelog

## [0.11.0](https://github.com/formless63/wirehub/compare/v0.10.0...v0.11.0) (2026-12-12)


### Features

* add guarded CAD imports, revision review and variant build planning ([00bec42](https://github.com/formless63/wirehub/commit/00bec426f3be4a6a80bbc14de6126189f2a919e4))
* merge workshop planning and dependency updates ([#52](https://github.com/formless63/wirehub/issues/52)) ([4c334e9](https://github.com/formless63/wirehub/commit/4c334e9ce7db7e462c43402a241860f5cb4e7911))


### Bug Fixes

* **deps:** update HTTP, process and XML dependencies ([ecbcd71](https://github.com/formless63/wirehub/commit/ecbcd71c9bef61a9b831cc0b0f53ff397d7e5923))

## [0.10.0](https://github.com/formless63/wirehub/compare/v0.9.0...v0.10.0) (2026-12-10)


### Features

* PLM items, change orders, search API and the one-page drawing sheet ([271cd05](https://github.com/formless63/wirehub/commit/271cd05eecebfbac8feeb1ca3554e2058b8ad1ef))

## [0.9.0](https://github.com/formless63/wirehub/compare/v0.8.0...v0.9.0) (2026-10-30)


### Features

* the workshop: native tool packs, devices, inventory, print and firmware ([3bc0c6c](https://github.com/formless63/wirehub/commit/3bc0c6c8b680564f23a5dee7d96ae210a7ed6ae2))


### Bug Fixes

* **deps:** security updates for better-auth, hono, nodemailer, zod, vite, vitest, undici and seroval ([cf3a6a5](https://github.com/formless63/wirehub/commit/cf3a6a5270597f38b8b77ec59269f7923d966557))

## [0.8.0](https://github.com/formless63/wirehub/compare/v0.7.0...v0.8.0) (2026-10-10)


### Features

* **catalog:** expand connector packs and add reviewed CAD discovery ([#25](https://github.com/formless63/wirehub/issues/25)) ([0a31744](https://github.com/formless63/wirehub/commit/0a3174490da0ff9f9107e4c07e74e9a6c06f41df))
* **workflows:** improve editor, catalog reviews and label printing ([#27](https://github.com/formless63/wirehub/issues/27)) ([d47cf3f](https://github.com/formless63/wirehub/commit/d47cf3f8ba1a46ed54d177fde46587ea3deafe1d))

## [0.7.0](https://github.com/formless63/wirehub/compare/v0.6.0...v0.7.0) (2026-10-09)


### Features

* **a11y:** per-route document title, one h1, skip link, landmarks and an axe-core run on every route ([9ee4085](https://github.com/formless63/wirehub/commit/9ee40857c50786d81b8de21377615568d35ec61a))
* **brand:** one mark in the top bar, dev favicon, social card and OpenGraph tags ([899cc37](https://github.com/formless63/wirehub/commit/899cc373225bd43ad27ab98100986ac6e902511f))
* **catalog:** parametric 3D for the starter connectors (DE-9, JST XH, terminal block in the base; XLR and RJ45 in their packs) ([46a4ff0](https://github.com/formless63/wirehub/commit/46a4ff028dc0ac7b33c8e92c56d5e650bc9b3cd0))
* **catalog:** part numbers on every starter body and design; drop the stray family number ([831ee9a](https://github.com/formless63/wirehub/commit/831ee9a65de7aa62d0338e4ed23f77878fc16eb1))
* **catalog:** polish the example designs: drawing sidecars with revision A, build notes, no end A/B wording ([b2f3518](https://github.com/formless63/wirehub/commit/b2f3518dd0c08fb1a8f1cc17337ad5e3ba712d0f))
* **docs:** Brother P-touch TZe tape labels, label templates as data and .lbx export (cs-gqbj) ([b6b1aa8](https://github.com/formless63/wirehub/commit/b6b1aa89c93c6fb2deef08cc1f21a27df3474a99))
* **docs:** set raster and vector PDFs in the embedded IBM Plex subsets ([7476fc5](https://github.com/formless63/wirehub/commit/7476fc5a2d14ec0846154d140cd9e6769456fdea))
* **docs:** SheetFrame, one frame and title block for every sheet ([08fbb97](https://github.com/formless63/wirehub/commit/08fbb975a77581a3654cfcdd928e843d4c173967))
* **docs:** wire labels carry the part number and both ends, an optional QR code, and a label-stock preset ([2c59420](https://github.com/formless63/wirehub/commit/2c59420da9f727ae05d292d6fea8ac23b1deece5))
* **docs:** wire spec sheet and headless text PDFs on the SheetFrame ([e892c34](https://github.com/formless63/wirehub/commit/e892c34fdb4edc275546b2f34cfb8a5cfc78c598))
* **editor:** connector nodes always list their pins with 16 px handles; art is a header thumbnail and a face toggle ([6ce3339](https://github.com/formless63/wirehub/commit/6ce33399ed8fec8a45cc5fd3c4448072d7b1dc36))
* **editor:** Documents preview at paper size, with zoom ([a66a668](https://github.com/formless63/wirehub/commit/a66a6689a3b3af525a146e4f5df3f84842bbe2d3))
* **editor:** face view enlarges dense faces to 16 px pin targets; the face toggle is presentation state auto-arrange measures ([7cd4a88](https://github.com/formless63/wirehub/commit/7cd4a88f30e821996a3d7c8388dfd35ce4a91db6))
* **editor:** fresh layouts keep open ends on the outside with the wire between them ([1515366](https://github.com/formless63/wirehub/commit/1515366263838c935daa2f77c89208c366a48f11))
* **editor:** node creator groups parts by kind and offers store matches ([a0f988e](https://github.com/formless63/wirehub/commit/a0f988e87685711c4a4a17e119ed96be79ace423))
* **editor:** wire from the keyboard through the connection table; canvas respects reduced motion ([4eb7e8d](https://github.com/formless63/wirehub/commit/4eb7e8de4c2419bcf270913650ac26c29f7ec8b5))
* **library:** fork to edit asks for the copy's id in an in-app dialog ([96718f7](https://github.com/formless63/wirehub/commit/96718f7a1c61bb0776e08dd0697527aa30946bfd))
* **model:** warn on conductors floating at both ends; name terminals for people in issues ([49f04e9](https://github.com/formless63/wirehub/commit/49f04e91f93729fd9b763695344a2d7b482e38eb))
* **nav:** grouped rail with avatar menu, Extensions page (Browse, Installed, Sources) and rail-module hub setting ([31579ce](https://github.com/formless63/wirehub/commit/31579ceadec2c8c90a6303a361c446f23ed24584))
* **packs:** part numbers for the domain packs' designs and parts, each pack in its own range ([9b41551](https://github.com/formless63/wirehub/commit/9b415515ff5b5ab552ba321c08f3e6a44264fff0))
* **prefs:** per-user UI preferences on the server (slot pins, theme, column choices) with localStorage fallback ([f182600](https://github.com/formless63/wirehub/commit/f182600d8726061809328c93ce4c47cd538e09ff))
* **settings:** system group intros become (?) tips ([bcc0cc0](https://github.com/formless63/wirehub/commit/bcc0cc070b1aa2bfa3e09bb5119f53f93b1dd697))
* **setup:** standalone first-run page, setup code moved up with a copy button, advanced options collapsed ([fcc3a91](https://github.com/formless63/wirehub/commit/fcc3a915135c2c92d5bc1e5ff1919a423361bcc5))
* **site:** documentation site at /docs/ (guide, reference, search, app tokens) ([76c08ab](https://github.com/formless63/wirehub/commit/76c08ababfde3e43e11436d7ea92ef4393cbf51e))
* **site:** README and home show the product; guide screenshots replace placeholders ([6bbba4c](https://github.com/formless63/wirehub/commit/6bbba4ceb0bc83d0de303e329a4e1211e05297e2))
* **studio:** in-app help links to the docs site, docs results in Ctrl K, WIREHUB_DOCS_URL ([2848260](https://github.com/formless63/wirehub/commit/2848260d5212095741a1830d41e33074f11e9bfe))
* **studio:** module slots, declared places and the Library Import menu ([8a3d676](https://github.com/formless63/wirehub/commit/8a3d6766200f56290ae990271543c32c39525d55))
* **studio:** read-only phone views for every route ([d624283](https://github.com/formless63/wirehub/commit/d624283049db8b7034bc467368e7a7b16d5a9566))
* **studio:** toasts and install drawer for installs, restart confirm and progress ([83a0d44](https://github.com/formless63/wirehub/commit/83a0d4465801d0028d222e38c13d390e79379384))
* **ui:** copy sweep - no docs paths, env vars, job-engine ids or internal names in rendered copy ([f884bef](https://github.com/formless63/wirehub/commit/f884bef680185e9861ccc52a882a4a19beecb066))
* **ui:** DataTable on TanStack Table, page anatomy primitives, adopted on Designs, Library, Jobs, History, Part numbers and Products ([850dbce](https://github.com/formless63/wirehub/commit/850dbceb2835eb8965bf35bd8de37c18afb7144e))
* **ui:** full design token set in tokens.css, with tokens.ts and the Tailwind theme generated from it ([bbe4237](https://github.com/formless63/wirehub/commit/bbe4237931b58d2c9705905bba1526eab5d7bb9e))
* **ui:** New hub strip (dismissal kept on the hub), empty states with docs links, a central help-link map and a (?) in the top bar ([6d8a286](https://github.com/formless63/wirehub/commit/6d8a286a80190e70dd675ff14aa9c540ec994fec))
* **ui:** shadcn-style primitives on Radix in WireHub tokens, a dev-only /dev/ui gallery, and Module settings adopting them ([887245d](https://github.com/formless63/wirehub/commit/887245d868292ed8cda2a7e4013325892747f88b))
* **ui:** skeleton rows on lists, optimistic delete, canvas opens already fitted, gallery shows page anatomy ([569074d](https://github.com/formless63/wirehub/commit/569074dafdff13379a1c1a6a61b473b20c7cd28b))
* **ui:** terminology - design as the noun, source/destination end, Reference field, Find a design ([388d020](https://github.com/formless63/wirehub/commit/388d0201585e0cc2f63d639c4afe223428e8ffa0))
* **ui:** undoable toasts for deleting a part or design, and a ten-second window before disabling a pack or clearing a module secret ([b3958ee](https://github.com/formless63/wirehub/commit/b3958ee957576ad92637d213a387e882cede0311))
* **wizard:** connect a new design by signal, by colour or leave it open, with a live preview ([54d5fae](https://github.com/formless63/wirehub/commit/54d5fae7a7bbbb05af0d5876e679e8e655146539))


### Bug Fixes

* **catalog:** keep node:crypto out of the browser import path ([03c504a](https://github.com/formless63/wirehub/commit/03c504a7d5ca43827b158aa7481bbfd76b607574))
* **catalog:** name the example designs' connector roles for what they are, not end A / end B ([90617a7](https://github.com/formless63/wirehub/commit/90617a74a87843411272245b7118304d8740d1e2))
* **ci:** generator check needs no install; drawing PDF is the chosen paper, landscape ([bcd6022](https://github.com/formless63/wirehub/commit/bcd602220587c284e3ac4c0bafa0d840ef69a7c2))
* **ci:** smoke export check expects models.json to differ from the starter ([819f12c](https://github.com/formless63/wirehub/commit/819f12c6b47adec9903ac33f6527a4861acd51ce))
* **docs:** build sheet end pages anchor the strip at its natural size and give it the row when nothing sits beside it ([3cc455d](https://github.com/formless63/wirehub/commit/3cc455d785dd21b8fbe52a7069b938da279119f8))
* **docs:** wrap, shrink, then ellipsize a long title in the sheet-frame title cell ([67f8eb1](https://github.com/formless63/wirehub/commit/67f8eb1aa237deee9a7ca78022beb684cc783588))
* **editor:** conductor colour words no longer read as signals in the wizard ([78bf062](https://github.com/formless63/wirehub/commit/78bf0622187fb7ea967cfac132c479b5895edae4))
* **editor:** restore the closing brace a merge dropped in editor.css, so the app bundle builds ([15b364f](https://github.com/formless63/wirehub/commit/15b364f41f7964b7e51ba63b5722aca19ea2ec52))
* **editor:** zoom and paper settings on the new UI primitives; UNAPPROVED state ([1afc51e](https://github.com/formless63/wirehub/commit/1afc51ef54bd244d4a5b77d18250c10b6dea7fb8))
* **model:** a stock-marked spare or no-connect conductor explains a floating conductor ([11b172f](https://github.com/formless63/wirehub/commit/11b172f4ddd6ba8af42a7f8adf13dda699f13afd))
* **model:** the resolver notes conductors it leaves unconnected as spares, so derived designs read clean ([86ec427](https://github.com/formless63/wirehub/commit/86ec4278d3cf0d0e70bf53844ae734361ed85bed))
* reconcile help map and export-menu test after merging navigation and P-touch lanes ([85f6447](https://github.com/formless63/wirehub/commit/85f644778eff1b93cdb36f4329a86c1118667c82))
* **studio:** docs base hook works outside a query client ([34981f8](https://github.com/formless63/wirehub/commit/34981f88bb4f65c26c199400d37d2acf191e740a))
* **studio:** throttled sign-in answers 429 with Retry-After and a rate-limit message ([93306ad](https://github.com/formless63/wirehub/commit/93306adceec75e70ec12219c8829a3cdd8bb142a))
* **studio:** type the throttled auth response ([67c9678](https://github.com/formless63/wirehub/commit/67c9678a6c0dfa1baf84960a7ea3a3f27a19484f))
* **studio:** unpack WOFF2 under jsdom (SVG logo save), update module wire-spec snapshots for the SheetFrame ([7575a13](https://github.com/formless63/wirehub/commit/7575a1303a60847e8be4d60de79e11e30e9bd5ce))
* **ui:** contrast hotfix - new --faint, --line-field and light --accent, with an AA contrast test ([6c1cdee](https://github.com/formless63/wirehub/commit/6c1cdeeb66660dc556fee31d2c73bdf477cbb863))
* **ui:** control width utilities win over the primitives' default full width ([eeaf96d](https://github.com/formless63/wirehub/commit/eeaf96d6acf21582d3a7606387626b2b8f88f1e8))
* **ui:** the help tip uses the 2xs type token ([84e5ad0](https://github.com/formless63/wirehub/commit/84e5ad069be6d5631884fdf37c4af814d7c604cf))

## [0.6.0](https://github.com/formless63/wirehub/compare/v0.5.0...v0.6.0) (2026-10-08)


### Features

* add optional GitHub and Google authentication ([#18](https://github.com/formless63/wirehub/issues/18)) ([1bcd955](https://github.com/formless63/wirehub/commit/1bcd955dc866ae1a559295fe00e19f586319bde6))
* module settings — modules declare secrets an owner enters in Settings ([418162e](https://github.com/formless63/wirehub/commit/418162e534f753b9d0091ef1271264364c58a955))
* preserve source opacity and Library model materials ([ddfdc11](https://github.com/formless63/wirehub/commit/ddfdc11cc13093db85d53546b10fd9ecc9cff135))


### Bug Fixes

* clarify cable samples and restore Library controls and PCB views ([#14](https://github.com/formless63/wirehub/issues/14)) ([989053a](https://github.com/formless63/wirehub/commit/989053a2c3af460c8a0fbbdd5c4750c8a7c36af4))
* **editor:** preserve paper proportions in narrow document previews ([#15](https://github.com/formless63/wirehub/issues/15)) ([a58743e](https://github.com/formless63/wirehub/commit/a58743edf70370690953c362f36b02a9a798aebc))
* improve runtime settings instruction readability ([#19](https://github.com/formless63/wirehub/issues/19)) ([a0d83d8](https://github.com/formless63/wirehub/commit/a0d83d88ffabaad110cc80bd231c648f4ac523d0))
* preserve STEP occurrence colors and PCB coatings ([#17](https://github.com/formless63/wirehub/issues/17)) ([705c228](https://github.com/formless63/wirehub/commit/705c2282d11672699f9c2eb640d3fbe643982112))
* purge module settings from old mirror history; tests follow module API 1.5 ([52bdb11](https://github.com/formless63/wirehub/commit/52bdb116e48a86e3ea85934472bfc5d362870001))
* recover Library artwork loads and preserve model cache compatibility ([#12](https://github.com/formless63/wirehub/issues/12)) ([e3c443f](https://github.com/formless63/wirehub/commit/e3c443f5fa8fdabbf6f924a7a1da5128910e1f11))
* retain complete paper and cross-section preview bounds ([#16](https://github.com/formless63/wirehub/issues/16)) ([b233683](https://github.com/formless63/wirehub/commit/b23368362a2593ddef8e3ea4ace03e7490d7dd33))
* **studio:** bound Store page height for scrolling ([#23](https://github.com/formless63/wirehub/issues/23)) ([a65fcc6](https://github.com/formless63/wirehub/commit/a65fcc68799fe329538b08a1d40fed6ca28e6820))
* **studio:** preserve navigation health and readable Store text ([#22](https://github.com/formless63/wirehub/issues/22)) ([6eedfd9](https://github.com/formless63/wirehub/commit/6eedfd91ce2b4d3982343269bfa341b7d342c34b))
* unify navigation, organize Settings and surface optional modules ([fd9f9e5](https://github.com/formless63/wirehub/commit/fd9f9e57094b35b896d146267ddfa6beb5efdd23))

## [0.5.0](https://github.com/formless63/wirehub/compare/v0.4.0...v0.5.0) (2026-10-07)


### Features

* add optional Mouser, DigiKey and LCSC supplier module ([b51e971](https://github.com/formless63/wirehub/commit/b51e971faf475f8aec075cea8bebaca2e3b4c293))
* complete runtime module and catalog maintenance follow-ups ([878d43c](https://github.com/formless63/wirehub/commit/878d43c64cb03faf8ef646da3b8031046a6951f5))
* configure store review policies and bound index downloads ([1e0c9bb](https://github.com/formless63/wirehub/commit/1e0c9bbcd853b391a35cb549f9df7a553ad4b728))
* **costing:** add explicit FX snapshot and operation-time panels ([e162f16](https://github.com/formless63/wirehub/commit/e162f16fefc91b821d1bb781745d5096eea8c7c7))
* embed brand fonts in vector and fallback PDFs ([dcd50c1](https://github.com/formless63/wirehub/commit/dcd50c13496940f6f0011e804a1a0d5861234312))
* **fx-rates:** save reference snapshots and derive cost reports ([6d9cd4f](https://github.com/formless63/wirehub/commit/6d9cd4f583a80095c2b39518bc090d48ab57231a))
* **modules:** apply signed runtime SQL with owner migration roots ([5e09347](https://github.com/formless63/wirehub/commit/5e093478279bac3365d4e6cab292fc609f136038))
* **modules:** edit cable drafts through guarded panel callbacks ([d905e25](https://github.com/formless63/wirehub/commit/d905e250c94d31626cb5a529d26cede03f709d94))
* **modules:** reconcile runtime job queues live in worker ([d3dd72c](https://github.com/formless63/wirehub/commit/d3dd72cc9e295d910cd10e545c4c5cd2d322660e))
* optional FX snapshots and operation-time labour estimates ([399c56f](https://github.com/formless63/wirehub/commit/399c56f1c65415e517d928cd0b1d63bd94b30741))
* **resolver:** add device pin and recipe field editors ([09f9839](https://github.com/formless63/wirehub/commit/09f98390c5c20640fce19f01c289c92295cfa341))
* **resolver:** fan out explicit signal pairings to inputs ([86c82c4](https://github.com/formless63/wirehub/commit/86c82c4760920374347def280b10bd4575ad5148))
* **settings:** edit numbering segments and rule conditions with forms ([a556126](https://github.com/formless63/wirehub/commit/a55612606758fac6d53ec5bb3c1aad86ffe6d4e2))
* **standard-work:** estimate operation times and adopt labour explicitly ([9b7f9b7](https://github.com/formless63/wirehub/commit/9b7f9b77a2633c080758c6900a73aa13fe3adabd))
* **store:** identify code modules before install preview ([97ae366](https://github.com/formless63/wirehub/commit/97ae366e3928f39dcbfef6a5c47b7f86688f27e8))
* **studio:** show and search cable product memberships ([790251f](https://github.com/formless63/wirehub/commit/790251f7d4035361872574826fb2d2801a0bd033))
* **suppliers:** add DigiKey and LCSC API adapters ([ecaa41e](https://github.com/formless63/wirehub/commit/ecaa41e73ade6c6084a6302fc5cd9c52548c0d97))
* **suppliers:** add explicit quote lookup and procurement panels ([ab25ea6](https://github.com/formless63/wirehub/commit/ab25ea61c65f6868ab2a5f27b18ec50867c4531d))
* **suppliers:** derive procurement reports and reviewed quote updates ([4309741](https://github.com/formless63/wirehub/commit/4309741f2b90eb99fe9c77fae373c0c9581d6ecc))
* **suppliers:** queue bounded exact supplier lookups ([3022b62](https://github.com/formless63/wirehub/commit/3022b6259cc9b9be6d86ff3b840480f008aeaa4a))
* **suppliers:** scaffold optional module and offer contracts ([e7c3cf8](https://github.com/formless63/wirehub/commit/e7c3cf8830018c3e6e31efe0627e52830a177850))
* **suppliers:** ship signed optional procurement module ([c00622d](https://github.com/formless63/wirehub/commit/c00622db216eaff5f159f1aa47d172d3ec02145f))
* **suppliers:** validate reviewed cost updates and provenance ([3638667](https://github.com/formless63/wirehub/commit/3638667318ff69c4a9199d1df5f0fb6de0055f16))


### Bug Fixes

* **catalog:** merge prototype-named tag keys as own data ([e2ddefd](https://github.com/formless63/wirehub/commit/e2ddefdca61bdbd2f69cd12cde7e0090739d56dc))
* **catalog:** preserve local auxiliary shape changes ([fac7336](https://github.com/formless63/wirehub/commit/fac73368207a4b51d67787c1411ee2bbfc7a8726))
* **catalog:** reconcile owned pack sidecars and model links ([2f251cc](https://github.com/formless63/wirehub/commit/2f251cc11350804b13ed7e0d39da3e088670034f))
* **catalog:** recover legacy nested auxiliary ownership ([b187045](https://github.com/formless63/wirehub/commit/b187045f2e47d6f8bbb92f28e06527dc3686936d))
* **catalog:** track auxiliary lists and configuration ownership ([e4b2a09](https://github.com/formless63/wirehub/commit/e4b2a090566fde7c2819b7e8851f4e364d8b2057))
* **costing:** preserve report quantities and complete module validation ([18b3ac0](https://github.com/formless63/wirehub/commit/18b3ac06056f18e94d3288f06d72bc21625a86aa))
* **fx-rates:** show snapshots with cable documents ([#11](https://github.com/formless63/wirehub/issues/11)) ([b56a813](https://github.com/formless63/wirehub/commit/b56a81318891beff5c998a9f873841d611e5c475))
* **jobs:** create live module queues before sending ([d17aee8](https://github.com/formless63/wirehub/commit/d17aee89ea63b9f5a155e6221965a8dab8048083))
* **packs:** respect PDF name token boundaries ([d9804c5](https://github.com/formless63/wirehub/commit/d9804c5c4d896cb0f37f1f2bfdb7f84b5cb0e370))
* reject host control documents in catalog packs ([c09e892](https://github.com/formless63/wirehub/commit/c09e892295a1e1114eca82c4945fd0288d0dc211))
* render installed pack artwork and load runtime browser modules ([#10](https://github.com/formless63/wirehub/issues/10)) ([4e74f19](https://github.com/formless63/wirehub/commit/4e74f1918dc71585c4d3cf82f5e212ca4b2a993b))
* respect PDF name boundaries during pack validation ([e6fe74d](https://github.com/formless63/wirehub/commit/e6fe74d9da95805a9cef4dfdabdde893045850a5))
* retain bounded webhook history and suggest cable variants ([1974396](https://github.com/formless63/wirehub/commit/19743969b70c77bd61b5064a31344ef28f3fc06a))
* **suppliers:** fetch LCSC prices in the requested currency ([3ae6ba6](https://github.com/formless63/wirehub/commit/3ae6ba6d7366ecb2196912010b12a40b21c17f37))

## [0.4.0](https://github.com/formless63/wirehub/compare/v0.3.0...v0.4.0) (2026-10-05)


### Features

* **branding:** licensed fonts and drawing art as hub data, used by sheets and PDFs; fonts and PDFs in packs ([e45f488](https://github.com/formless63/wirehub/commit/e45f4881673225827431dc76ef3535411f6c852b))
* **model:** board and adapter proposals from resolver gaps ([8ff4ccf](https://github.com/formless63/wirehub/commit/8ff4ccff26c28b069a718a2eef0f641accdf10ee))
* **model:** generic device resolver — device profiles, conditioning recipes, hazards, ranked options, derived designs, recipe drift and inference ([4564024](https://github.com/formless63/wirehub/commit/45640245a194b6358e9e04f754d2afddb6f7edca))
* **model:** pn counter exclusions, range unions and multi-segment matches; cable-end and board/shell rule selectors ([9bf90bd](https://github.com/formless63/wirehub/commit/9bf90bd712a765ad06c44dccb10c519315224cc6))
* **model:** product families, variants, merge and split, the lineup, and make/contract/buy routes ([f951dd8](https://github.com/formless63/wirehub/commit/f951dd8554aca3a2aa338f1eb8caff754f61cd54))
* **model:** revisions of library records, where used per revision, variant numbers; feat(modules): revisionSources extension point (module API 1.2) ([56349b9](https://github.com/formless63/wirehub/commit/56349b94ac595c2b53bcf94d5399ac93b05156b0))
* **packs:** a pack ships a drawing photo as an asset-library image with its index entry ([8899e6d](https://github.com/formless63/wirehub/commit/8899e6debcbc038f3ef0b75dabec01f22ded0223))
* **packs:** bench-rules.json and pcba-pads.json as owned pack data; preview validates what will run ([b77ea2a](https://github.com/formless63/wirehub/commit/b77ea2aedca242d942ff57b45508cc120af4d0eb))
* **packs:** resolver examples — a PC serial port to an RS-485 device through a converter board, a line output into a mic input through a pad, a control unit to sensors of two pinouts ([280b21a](https://github.com/formless63/wirehub/commit/280b21a394f29dc6e701b81fd8a04fd7d32a360d))
* **packs:** signed vendor PDFs and fonts as pack assets, served by /api/blobs with safe headers ([93237e3](https://github.com/formless63/wirehub/commit/93237e34c685cfe255c5f1d70a46d91d09c32211))
* **store:** record the official store index public key (key id 289BB53D1B721017) ([e9b1175](https://github.com/formless63/wirehub/commit/e9b11755a9ec2f0de0648889724aa3c2ff3789ef))
* **store:** record the wirehub publisher key and sign bundled packs in the pages workflow ([6bc4ff5](https://github.com/formless63/wirehub/commit/6bc4ff5ab3ccf691c462df6bd9cf1d1f3ae5d0d2))
* **studio:** "Which cable do I need?", the resolver API and the editor's Recipe tab ([ed41822](https://github.com/formless63/wirehub/commit/ed418223e46539ddb848253412dc683b2cc98ddf))
* **studio:** product pages, the lineup (JSON/CSV), product.changed webhooks, route badge and sourcing fields ([3c520dc](https://github.com/formless63/wirehub/commit/3c520dce7740a70805224a5e291870c1f8aeafd5))
* **studio:** record Revisions section, revisions API, and the base compare view in fields, 2D and 3D ([5754933](https://github.com/formless63/wirehub/commit/575493396c47226e5178ea17a1f130f0392514c5))
* **studio:** review proposals — drafts on "Which cable do I need?", decline (remembered), accept as a development board, the Proposals tab and /api/proposals ([22282e1](https://github.com/formless63/wirehub/commit/22282e18e88ee80b82b0a335f20a7484d2187c86))


### Bug Fixes

* **catalog:** revision model-link keys take a part number as &lt;part&gt; (migration 0022) ([d908a2c](https://github.com/formless63/wirehub/commit/d908a2c5897ee0cbeb369c750b653862eb1754fa))
* **model:** no false recipe-device-unknown for requirement ends; one warning per design for missing devices ([003b745](https://github.com/formless63/wirehub/commit/003b7453250f89b8315e7408c48e258fe6c455c1))
* **packs:** preview, files and Postgres agree about a pack ([f0bb284](https://github.com/formless63/wirehub/commit/f0bb284a500a28f9407e76905a33c6ea938e6ad7))
* **settings:** a library that cannot be read leaves the branding art out; part-number settings hint ([d2925d4](https://github.com/formless63/wirehub/commit/d2925d4c2464cb7b64e2a55d1f81593de98f8629))
* **store-index:** read OFFICIAL_STORE_PUBLIC_KEY with or without a type annotation ([72ee451](https://github.com/formless63/wirehub/commit/72ee4510379385ecd431d184e01dd8088563858a))
* **store:** injectable official index and tests off the real store; chore(ci): bump all GitHub Actions to current majors ([ec54eef](https://github.com/formless63/wirehub/commit/ec54eefd140fab287bdd2d00c6aeba7ac683dc55))
* **studio:** file stores layer pack wire library, depictions, tag review and part-number data; extend pack parity fixture ([bbb518c](https://github.com/formless63/wirehub/commit/bbb518c274c82e4e3a1221ebe15f389f50697d48))

## [0.3.0](https://github.com/formless63/wirehub/compare/v0.2.0...v0.3.0) (2026-10-05)


### Features

* declarative part-number schemes and validation rules as data ([ac28a37](https://github.com/formless63/wirehub/commit/ac28a374b3b1f0131d6a54776c190b8ea35f5b8a))
* **history:** mirror-purge tool and docs for older mirror history ([bb25ca1](https://github.com/formless63/wirehub/commit/bb25ca17b6f038b4c1044522931edb58bff64c19))
* **modules:** bench work instructions as a module extension point ([b8e9bc7](https://github.com/formless63/wirehub/commit/b8e9bc7683a01933ba23bb121d0d4170aa1a6976))
* **modules:** delegate every registry member live; art and bench steps follow a registry swap ([be56a37](https://github.com/formless63/wirehub/commit/be56a37395a463b88d2e5e0ff101a11f51546942))
* **modules:** runtime code modules installed as signed packs, loaded into a live registry, with Restart WireHub ([ed1e481](https://github.com/formless63/wirehub/commit/ed1e4815fc64e96da20dbb9ef98d3453844b84fa))
* **settings:** rotate WIREHUB_SETTINGS_KEY without downtime ([9718339](https://github.com/formless63/wirehub/commit/9718339412200f4363e1e4acb201f76613d4104a))
* **site:** shared shell, home, docs placeholder, generator at /generator/, browsable module store ([75f6ddb](https://github.com/formless63/wirehub/commit/75f6ddbd9bb8210f35e8b657da690b6d9faee09d))
* **stack:** Restart WireHub smoke on the compose stack; keep the code-module host across first-run setup; code-module env in compose ([7aa2841](https://github.com/formless63/wirehub/commit/7aa28410e1b7320630dcd55e4bb2bb3ab37347eb))
* **store:** stores carry code modules: the action builds modules/ into signed packs; skill and template updated ([820aa59](https://github.com/formless63/wirehub/commit/820aa590d754dc4183d0707487a2d62def625ee8))
* **studio:** load runtime code modules in the page, consent before install, Settings for code modules and Restart WireHub ([5749575](https://github.com/formless63/wirehub/commit/5749575e4df491598b6c0dcab7f1c3e7b85fcf9d))
* webhook settings UI, pack-carried schemes and rules, docs and skills for declarative configuration ([e302c72](https://github.com/formless63/wirehub/commit/e302c729ddb5918475f628ea39a67d72156721d1))
* **webhooks:** subscriptions, signed deliveries as jobs, delivery log, event emission ([c6368e1](https://github.com/formless63/wirehub/commit/c6368e19197500cc2e2e22bb408530e70cf2908e))


### Bug Fixes

* **settings:** a host without code modules says so quietly, not as an alert ([51169fa](https://github.com/formless63/wirehub/commit/51169fa46185b73507d00c96eb739ff3e1da9266))

## [0.2.0](https://github.com/formless63/wirehub/compare/v0.1.0...v0.2.0) (2026-10-05)


### Features

* a crimp contact's rated current feeds the contact-rating rule ([dd0dd80](https://github.com/formless63/wirehub/commit/dd0dd802de0eb31795b4b3d7c0ff0672f41b523a))
* **art:** packs and modules contribute connector drawings, body layouts, depictions and sheet art ([881706c](https://github.com/formless63/wirehub/commit/881706c77386214ed6dda522cc2321ffef13c947))
* **art:** side-view connector drawings as pack data, and licence and provenance on art records ([076d10c](https://github.com/formless63/wirehub/commit/076d10ce5ca2a15a8491cf35730ea614c9537804))
* **board-import:** paint gerber art on the board's 3D model; plan shows replaced art as changed; gerber step-and-repeat, inch macros, routed slots ([e2cab58](https://github.com/formless63/wirehub/commit/e2cab582f6d7b71defdce87ce82ac8aa65c2861e))
* **board-import:** public board-import module for KiCad, Gerber and fab BOM files ([da6f28b](https://github.com/formless63/wirehub/commit/da6f28bd0e120b0a369334af4dd6328ab638d0b4))
* **board-import:** the kicad-board importer can propose components and placed parts from the footprints ([fd81206](https://github.com/formless63/wirehub/commit/fd81206e4066177137976d6c7fc7920bb2ce3bb1))
* **compose:** the worker service, its memory cap and its deploy test ([d0efb3b](https://github.com/formless63/wirehub/commit/d0efb3bcf45f723361a140f7aa8b872112b900fa))
* Connect known pins — propose the joints the signal tags settle ([71adc74](https://github.com/formless63/wirehub/commit/71adc74137871cedfb3f116339e1ec283586d7c9))
* **costing:** part prices, quantity breaks, BOM cost roll-up and labour (cs-5k1.17) ([f0ab3c0](https://github.com/formless63/wirehub/commit/f0ab3c0babe900ab23b5ba0067cc91394bbd7a59))
* crimp contacts, seals, plugs and tools per cavity ([7056c7c](https://github.com/formless63/wirehub/commit/7056c7c322f0f67709d61fba3b159ec24c776d4a))
* **csv-library:** a from/to pin CSV becomes a proposed design (connection-list importer and the Library's Connections CSV dialog) ([29ee1ba](https://github.com/formless63/wirehub/commit/29ee1ba8f02d8faa14d03300a1b8ffd3b65735b9))
* **csv-library:** update-existing mode, board and kit kinds, XLSX input ([aa1cee8](https://github.com/formless63/wirehub/commit/aa1cee82e7747dbab1b31d618dc63a112f747a25))
* **docs:** a sub-assembly's cost rolls up from its own BOM and labour ([0540c04](https://github.com/formless63/wirehub/commit/0540c04aacbd7f04d683f5b0f534a9356d2be4af))
* **docs:** CSV/XLSX production exports, continuity tester export with test parameters, wire labels and label sheet ([37fcd67](https://github.com/formless63/wirehub/commit/37fcd67f4872ab413bdb0452b38972b64e8de1bd))
* **docs:** formboard drawing (true-length layout, pegs, tiled pages) and generic design specs ([795a269](https://github.com/formless63/wirehub/commit/795a269a35b79fabad75e7520a413ad206c077fd))
* **docs:** sub-assemblies in the BOM, build sheet, continuity spec and schematic ([758bff2](https://github.com/formless63/wirehub/commit/758bff2bf777fe409bd166b63c2fdb445f9369ca))
* editable label text per segment, connector and core; electrical-rule tests and docs ([351b5cb](https://github.com/formless63/wirehub/commit/351b5cbca8181f10ba81376d555312d0fcbb1482))
* **editor:** crimp housing editing on connector bodies; the connector form shows the body's housing read-only ([0e00239](https://github.com/formless63/wirehub/commit/0e00239644efe74e87ef2409a8a80feff83f03ca))
* **editor:** extension slots for inspector, documents, exports and library detail ([6ad8b4a](https://github.com/formless63/wirehub/commit/6ad8b4a1f7f6a6f546098a99f37fd41fbebaf467))
* **editor:** Make variant — copy a cable onto another trunk stock ([9be5d2b](https://github.com/formless63/wirehub/commit/9be5d2bf7f15c35fa149366518bb8c9b59e6643e))
* **editor:** node picker offers cables as sub-assemblies, wired to the best port ([1fe5ab3](https://github.com/formless63/wirehub/commit/1fe5ab3cc8309528395c04d718fd4cb20d089f1d))
* **editor:** place, draw, connect, open and pin sub-assemblies ([43ebf8d](https://github.com/formless63/wirehub/commit/43ebf8d3ad8f2c6dfa88f853dd4e8be6952ae95b))
* **editor:** price-break table in the Library cost section ([d06820f](https://github.com/formless63/wirehub/commit/d06820f9d9aea4a40eb0b3e8b8fa35889d90fc8a))
* electrical rules, engineering settings, release approval model and routes (wip) ([0acc7f0](https://github.com/formless63/wirehub/commit/0acc7f0fd61962198133fa55d5238d1fa686ef60))
* **formboard:** keep captions off glyphs, pegs, ticks and each other ([5119371](https://github.com/formless63/wirehub/commit/51193716b5384783df15a49ff77f0809d06a29c7))
* headless document rendering (CLI and API), wire labels on the build sheet, pluggable tester exporters ([0a0aa8f](https://github.com/formless63/wirehub/commit/0a0aa8fa47dc431de84759ff93a17efebdfabf37))
* **history:** change history API on both backends, with restore as a new change set ([e727dec](https://github.com/formless63/wirehub/commit/e727decb74d312e29f69d47c6ed4c00dc880859c))
* **history:** History in the phone navigation sheet ([255c486](https://github.com/formless63/wirehub/commit/255c486e848e9abb4aa4e09c9fb7eb95cb4983ce))
* **history:** History panel per design and library record, and a hub-wide History page ([0939dfd](https://github.com/formless63/wirehub/commit/0939dfd458642c2ac7c95d6506947be29f0f8f1d))
* **history:** opt-in git mirror of every change set as a worker job ([70503ca](https://github.com/formless63/wirehub/commit/70503ca22c0542bfcb84c2e9570c731b61e70da4))
* **history:** restore a drawing photo from the history ([bc1db44](https://github.com/formless63/wirehub/commit/bc1db44fd6b2571b7eff1172d8ba910011d26bdd))
* hub branding settings (organisation, logo, rights line) on every document ([30f12ae](https://github.com/formless63/wirehub/commit/30f12ae4f03ae3f623c1b7283c30d6346173204d))
* **interop:** WireViz YAML import/export and bulk CSV library import (cs-5k1.18, cs-5k1.19) ([26929b5](https://github.com/formless63/wirehub/commit/26929b5ef744103fb089a2ba2aec4cf3c9817da6))
* Library compare slot for modules, plus a generic field-diff compare ([066d74a](https://github.com/formless63/wirehub/commit/066d74a56f72ff68c359257fea41b1c8448260d9))
* **model:** crimp contacts, seals, plugs and tools per cavity (wip) ([9009324](https://github.com/formless63/wirehub/commit/9009324ab8a5d7e5947704daf9037e5784b83a23))
* **model:** per-design current overrides and thresholds for the electrical rules; cite the ampacity table ([1627636](https://github.com/formless63/wirehub/commit/1627636fc5cad0db03b4b720ef1b3effe2f170d9))
* **model:** per-record license, provenance and derivedFrom ([6164ee9](https://github.com/formless63/wirehub/commit/6164ee96784afdaa032f67b4d8f0fb6cacff5cb1))
* **model:** sub-assemblies — a design placed in another, its ports, flattening and pinning ([acc8e51](https://github.com/formless63/wirehub/commit/acc8e515861fb724910e05ef091b57a36ae82eb5))
* **modules:** derived records, panel/route props and registry lookups in @wirehub/modules ([9a20cbb](https://github.com/formless63/wirehub/commit/9a20cbbca881ed7a84310ed328c9d521db9bbcd5))
* **modules:** example module exercising every extension point, with end-to-end tests and docs ([31a492a](https://github.com/formless63/wirehub/commit/31a492a4e13d9a672d1992a85cda39f2171bfb74))
* **modules:** job queues registered through an integration, with pg tests and docs ([10922a8](https://github.com/formless63/wirehub/commit/10922a83561de9b3360895672c15c1b263b53e66))
* **modules:** raw-bytes upload route for importer jobs, used by the SPA ([d79f851](https://github.com/formless63/wirehub/commit/d79f8518b8b99379fa38c4b6ccde6408b2c9441d))
* **ops:** Backrest post-snapshot marker, jobs deep check, backup/restore/audit/parity alerts ([07125ad](https://github.com/formless63/wirehub/commit/07125ad00d0719313803b6d0950116194d62506e))
* **packs:** carry depiction and art images in uploaded, URL and store packs ([5cf33e4](https://github.com/formless63/wirehub/commit/5cf33e41aa94b654dae12cce504acbac69673782))
* **packs:** install a pack from a file or https URL, Packs panel and fork to edit in the UI ([c349671](https://github.com/formless63/wirehub/commit/c3496712f62a76b0b5d5c971263c3e3213f146dd))
* **packs:** pack badge, guard pack vocab entries and designs, retire dropped-but-used records, role in /api/me ([915edfa](https://github.com/formless63/wirehub/commit/915edfad7c360ab305d9813c637cf4eaa54d3afa))
* **packs:** pack lifecycle on files and pg (update with diff, disable, read-only, fork) ([7143afb](https://github.com/formless63/wirehub/commit/7143afb8fdaeb9ece0d75f7891fb29f17a160d62))
* part-number health (duplicate detection, refusal on save, report page) ([9cb468e](https://github.com/formless63/wirehub/commit/9cb468eba8eec5ab89023d0b09680331533fb82e))
* per-tool crimp heights and the applicator picked per cavity ([296abe8](https://github.com/formless63/wirehub/commit/296abe86d5283514f8dfc6dc9de3e633a2977c7f))
* release approvals on saved versions (model, API, UI, migration 0018, documents), engineering settings page ([fcd6084](https://github.com/formless63/wirehub/commit/fcd6084ad9dc7c358d6849cfd42f06b1109cb9d5))
* **render:** embed Liberation Sans in the formboard vector PDF ([7d71635](https://github.com/formless63/wirehub/commit/7d7163586365b5151faa7a6b792c13fdf897a024))
* **settings:** adopt the server's values, upgrade safety nets, owner-only settings privacy ([7a408fb](https://github.com/formless63/wirehub/commit/7a408fb79617484c50eb0319e51612058d38d109))
* **settings:** SVG logo upload (drawn to a PNG on the server) and a wire spec file prefix ([02279f3](https://github.com/formless63/wirehub/commit/02279f35237851553fe6b0d5c8a8bd306c779242))
* **settings:** title-block general note and tolerance rows in the settings page ([402e697](https://github.com/formless63/wirehub/commit/402e69755a1c34273bed21dcae1ed456d7804944))
* **store:** signed catalog store index and Browse store in the Library ([49b00ac](https://github.com/formless63/wirehub/commit/49b00aca84541cca13ba348d585485797ae81457))
* **store:** signed pack manifests, publisher keys, review status, yanking and revocation ([4f7ebc8](https://github.com/formless63/wirehub/commit/4f7ebc839d078c666d1041a20f15557620ca9c89))
* **store:** store template, build-store action and hosting guide ([0b0e269](https://github.com/formless63/wirehub/commit/0b0e2698140455428c48819bc496c38bd726543b))
* **studio-api:** push vocabulary, tag corrections, wire library, build files and drawing details ([2f4c3c2](https://github.com/formless63/wirehub/commit/2f4c3c222eb5e5d1718037d280979d64decaaae5))
* **studio:** deep health check and monitoring webhook ([d90518a](https://github.com/formless63/wirehub/commit/d90518a23962afbfac210d60e14cecb703f20122))
* **studio:** dev-server artwork writes in a unit of work, with dry runs ([e3f6d16](https://github.com/formless63/wirehub/commit/e3f6d16e4c80cd4c95d8477134626b8302df23c2))
* **studio:** headless renders draw the store's artwork and a revision's frozen artwork, and carry PN proposals ([aef2ffa](https://github.com/formless63/wirehub/commit/aef2ffaccbe88a129bdcabd0590d36821e52b43a))
* **studio:** history follows a design across renames; restore lists and build files ([d578d81](https://github.com/formless63/wirehub/commit/d578d81cc409887431227e6765b4aef03ea0fc15))
* **studio:** import jobs in the SPA (progress, plan review, publish) and the Jobs page ([d44f5ab](https://github.com/formless63/wirehub/commit/d44f5ab87177e555f033b682a8bbd0447821872f))
* **studio:** live catalog and lease updates from GET /api/events ([aa2d00e](https://github.com/formless63/wirehub/commit/aa2d00e072292f5cdb8bb8fc5d4badd7ffc1b7bc))
* **studio:** module migrations runner (mod_&lt;id&gt; schemas after the base's) ([eb88e80](https://github.com/formless63/wirehub/commit/eb88e800469c604a66a94fbccf379c9c293e0035))
* **studio:** module panels and exporters in the saved-revision view ([32c0fe6](https://github.com/formless63/wirehub/commit/32c0fe6d50b35bc1a83452ac8dceca7d59db0918))
* **studio:** modules declare derived records and owned directories (files and pg) ([972004d](https://github.com/formless63/wirehub/commit/972004d0b157ab4eb831db6b6d4384f95f4f5a75))
* **studio:** mount module auth providers in Better Auth ([e86138c](https://github.com/formless63/wirehub/commit/e86138ccbd0116176aa55e8606a1036a868d9c6a))
* **studio:** mount module panels, routes, importers, exporters and the commit hook in the SPA ([8386ec1](https://github.com/formless63/wirehub/commit/8386ec191d61a65dc5d19ba23c22e9eb04cad28d))
* **studio:** part-number scheme step in first-run setup ([175f3ef](https://github.com/formless63/wirehub/commit/175f3ef6bf43debda1a269d4943e2050fffafc2a))
* **studio:** Place in… on the cable list and a Used in panel in the workspace ([2695a1d](https://github.com/formless63/wirehub/commit/2695a1dbce5ce568dd89d8614391a7a389f9671e))
* **studio:** print the HTML sheets to PDF through an optional browser engine ([6d115a5](https://github.com/formless63/wirehub/commit/6d115a57fd793d27a858e92e85e684d6876c8ffb))
* **studio:** runtime settings in the app, env as an optional lock ([75eb492](https://github.com/formless63/wirehub/commit/75eb492da9b05b72fb6ac5c473151f407088c7a7))
* **studio:** server routes for module importers and exporters ([5be8807](https://github.com/formless63/wirehub/commit/5be8807883f7fada6661ec67d8031528cd3419f9))
* **studio:** store sources, add and manage catalog stores in Settings ([92c1b78](https://github.com/formless63/wirehub/commit/92c1b78411e2c1a42106f535163709417ce2f357))
* **studio:** studio-api client (pull, dry-run push, push, single calls) ([18d72f7](https://github.com/formless63/wirehub/commit/18d72f7e4eb2ff0c00914068bfb059df87a2a038))
* **studio:** sub-assemblies — design library, where used, refused deletes, frozen versions ([99c03fb](https://github.com/formless63/wirehub/commit/99c03fb222578f3bae1c9e75184c31abd0f6f70f))
* **studio:** the git mirror schedules without a worker; quiet scheduled runs leave no job row ([49669e0](https://github.com/formless63/wirehub/commit/49669e0c3afd61624262fc2857a63e842c506fd6))
* **studio:** the wire spec sheet headless (route and render CLI, html/svg/pdf) ([45929b9](https://github.com/formless63/wirehub/commit/45929b920d22774d9456f4b2eebcf67fbb53c362))
* **studio:** the worker and job queue (Postgres plan Phase C) ([063920b](https://github.com/formless63/wirehub/commit/063920b9b96c817e53abb50887a25ecf8b5e9e2e))
* **studio:** vector PDF for the formboard (SVG subset to PDF operators, no raster) ([63092f8](https://github.com/formless63/wirehub/commit/63092f8d2c8a7370f09ffb33e182afaf8e21bd30))
* **wireviz:** DIN/TEL/TELALT colour codes verified against WireViz's table, flow-style export, shield pigtail mapping ([07e4046](https://github.com/formless63/wirehub/commit/07e404677197c2c7de230353d5da2c4bbaccfafe))


### Bug Fixes

* **art:** XLR3 contact numbering and USB-A contact order from manufacturer and USB-IF drawings ([c13c47f](https://github.com/formless63/wirehub/commit/c13c47f6d429e7b55745482b3cc243360f3c7309))
* **av-video:** licence and provenance on the jp21 family record ([b7a21e0](https://github.com/formless63/wirehub/commit/b7a21e00dd9aa719cb7a97cbfd871e3a9e029938))
* **csv-library:** the importer's notes say why each row was left out ([d467ddb](https://github.com/formless63/wirehub/commit/d467ddb083574d2cf58011705433989a81ec8d56))
* **docs:** reword the ground-landing mass text when a stock has no copper screens ([058c82d](https://github.com/formless63/wirehub/commit/058c82d5a2e9988acd8d66f4373f44dd452c0419))
* **history:** photo restore joins the stale-write check; legacy photo files restore from git ([59da65a](https://github.com/formless63/wirehub/commit/59da65ae351ff87f217a088e7c6419502d475b17))
* **history:** the standalone server passes the history routes their query string ([002036a](https://github.com/formless63/wirehub/commit/002036a696fecc2305a4899bce3f7dde0e8158eb))
* **models:** re-key a board's model link when a pack changes or removes its art ([96cec01](https://github.com/formless63/wirehub/commit/96cec01eb279adb76b66d88db1144c1b98d55209))
* **packs:** record the depiction and art files a pack owns; update and disable replace or remove them (cs-093) ([9c4fc57](https://github.com/formless63/wirehub/commit/9c4fc578e8b01791c0a3cbfe5153673b846d9dd2))
* **pg:** close the LISTEN client and in-flight loads deterministically; serve an installed pack's depictions from the blob store ([fb48cd7](https://github.com/formless63/wirehub/commit/fb48cd70e026f60dd8e5d3f3e7f49b602de323b7))
* **pg:** serve depiction art by content address on files, keep version artwork binary, pass blob stores in the pg suites ([777d043](https://github.com/formless63/wirehub/commit/777d043c426acc05ee426383c7e8b16843bf68bf))
* **studio:** keep the Library list actions in their order (Connections CSV last) ([c1389e7](https://github.com/formless63/wirehub/commit/c1389e7d9c3bf8312091e8a8cf653dc142f5859c))
* **studio:** re-key a board's model link on art upload; sweep unreferenced cached models ([1211920](https://github.com/formless63/wirehub/commit/1211920600f3881fa0967ebb1b9a345c8cfb1d8e))
* **studio:** the standalone server passes documents, exports and the design library their query string ([b16fe2d](https://github.com/formless63/wirehub/commit/b16fe2db2d89df45534bd55733562375f20eda3a))
* **wireviz:** a design placing sub-assemblies says they are not carried over ([9088b74](https://github.com/formless63/wirehub/commit/9088b74b414a90461938b588e3ec4755cbaf2216))

## 0.1.0 (2026-10-05)


### Features

* **catalog:** the catalog codec — explode a tree into rows, render rows back ([3904e59](https://github.com/formless63/wirehub/commit/3904e59d55b7d8429f6c50f1ee4f2d3e9e106ee7))
* default stack with Garage object storage, PostgreSQL 18 and backups ([4fc0a76](https://github.com/formless63/wirehub/commit/4fc0a76a4fbd8f4c52d688b029f47346cc58af0e))
* **env:** rename STUDIO_* variables to WIREHUB_*, keep the old names as a fallback ([af6509d](https://github.com/formless63/wirehub/commit/af6509dce529fc20bb0e12e9fe949375154cdf52))
* first-run setup and the automotive domain module ([2002a5f](https://github.com/formless63/wirehub/commit/2002a5f351521760d62e2ea9461a2e96251cd3c9))
* license WireHub as AGPL-3.0-only with a module exception ([de2c41c](https://github.com/formless63/wirehub/commit/de2c41c3675c5c5392b53d5746b7493ee3a26eac))
* **modules:** split serial, networking and audio into domain packs ([530df7b](https://github.com/formless63/wirehub/commit/530df7b9cfa75f1047d5b12aeb14ffc25d06c3f4))
* **setup:** setup code, unticked modules, packs beside the catalog, *_FILE variables ([7eb039d](https://github.com/formless63/wirehub/commit/7eb039d20eef84f4ebdbf9eb939ec89e5c50615f))
* **site:** config generator on GitHub Pages; releases with release-please ([ff41043](https://github.com/formless63/wirehub/commit/ff410430cc83a172a919b22f9257e95cde3f624b))
* **stack:** one compose file with profiles and self-bootstrapping secrets ([e4b04e2](https://github.com/formless63/wirehub/commit/e4b04e22789f1fc0881149af99aeab04b79518d8))
* **stack:** the database is the default; backups through studio_ro with restore checks (S1, S2, S6, S10) ([fc344b9](https://github.com/formless63/wirehub/commit/fc344b90988adb55febe5a460f8ec94f45b73e38))
* **studio:** adopt a file deployment at migrate time; the first admin claims it ([7c406c3](https://github.com/formless63/wirehub/commit/7c406c3016a46b23bb3047a9762296d98bce4591))
* **studio:** artwork and catalog docs are staged record kinds (B7, file backend) ([37224f2](https://github.com/formless63/wirehub/commit/37224f26ddfaa3827f205ce28835ae0c05e5f1b9))
* **studio:** bytes by content address and SVG entity refusal (B4) ([ec1abb6](https://github.com/formless63/wirehub/commit/ec1abb606cf6b76e344875fed93f69bd7209ac59))
* **studio:** converted models as derived blobs on Postgres (B10) ([2515dbd](https://github.com/formless63/wirehub/commit/2515dbd20e2dfefc873b3cee004dac96325e6208))
* **studio:** edit locks in Postgres and the events stream (B6) ([a663ab2](https://github.com/formless63/wirehub/commit/a663ab2e2d002de21c6b6f248a078124d0a0f0fe))
* **studio:** first-run setup creates the organisation, its catalog and the admin (S3) ([dffa87e](https://github.com/formless63/wirehub/commit/dffa87ee09bb30cff6061a2866a85ba32826f2b5))
* **studio:** first-run setup on Postgres, and pg:import --if-empty ([f5f5aae](https://github.com/formless63/wirehub/commit/f5f5aae09e392363c181581f03aa9546b3aaf7b5))
* **studio:** import a file catalog into Postgres as one change set ([565028c](https://github.com/formless63/wirehub/commit/565028cbb1f6c6228e93b7483fd3e11724114875))
* **studio:** model links are a staged record kind (B0) ([b6cd059](https://github.com/formless63/wirehub/commit/b6cd059442a312ec3bcc2ba4adf0efdbed443340))
* **studio:** People page, environment guard, and the indicator on Postgres (S4, S5, D6) ([afac826](https://github.com/formless63/wirehub/commit/afac82627dd6d0a008b3b9543d68491a4c41c818))
* **studio:** personal API tokens (B12) and RLS on the auth tables ([6d7f9f7](https://github.com/formless63/wirehub/commit/6d7f9f7b5f30800a8d777a39defbe881baf871b6))
* **studio:** pg:gate (S1), pg:import, pg:export and db:* commands ([437605a](https://github.com/formless63/wirehub/commit/437605a4d9ff6824f421abbec32dc42d3e724b14))
* **studio:** POST /api/batch, ?dryRun=1 and /api/docs (B13) ([926978f](https://github.com/formless63/wirehub/commit/926978fefbf12ed2d135d58c9104921ad60d349e))
* **studio:** Postgres scaffold, schema migrations 0000-0013 and the pg test harness ([28889ab](https://github.com/formless63/wirehub/commit/28889ab20ebba1feee2754b9450307f5635c18dd))
* **studio:** sign-in on Postgres — local accounts, people, invitations (B8) ([5926b05](https://github.com/formless63/wirehub/commit/5926b053d8a55383c17e843e5a07711b7a1ae547))
* **studio:** the catalog export is for owners and editors ([958cba7](https://github.com/formless63/wirehub/commit/958cba7d9eaa5355397d17f27fb2efbd10a19cfb))
* **studio:** the Postgres read path — snapshot, read stores, WIREHUB_BACKEND=pg ([cc93f93](https://github.com/formless63/wirehub/commit/cc93f939e6482bc00cde5e4e1d40cf1dfcc83d91))
* **studio:** the Postgres write path — one transaction per change set (B1-B3, B7, B9) ([76c8900](https://github.com/formless63/wirehub/commit/76c8900a3ff6602fd199d0fcf309fb5d0f584514))
* **studio:** WIREHUB_TRUST_PROXY; sign-in trusts the address the hub was opened at ([47e9b79](https://github.com/formless63/wirehub/commit/47e9b794a47e0fae3837b189d8bd49b338973f43))
* WireHub logo, icons and brand tokens ([6af399d](https://github.com/formless63/wirehub/commit/6af399df8a4a32d362ad21645b2a132a3e24b734))


### Bug Fixes

* **backup:** give pull --rebase a committer identity so rebases work on hosts with no git config ([b8ef350](https://github.com/formless63/wirehub/commit/b8ef35026146a28865f846a9992c4fc4138e5a0b))
* let the browser bundle link the catalog's pack installer ([7a466fe](https://github.com/formless63/wirehub/commit/7a466fe72ad364c64dc553df8ade7c0fbecd4934))
