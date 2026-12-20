export const DOC_CATEGORIES = ["Setup", "Generate", "Library", "Shortcuts", "Settings"] as const;

export type DocCategory = (typeof DOC_CATEGORIES)[number];

export type DocBlock =
  | { type: "p"; text: string }
  | { type: "ul"; items: string[] };

export type DocArticle = {
  id: string;
  title: string;
  category: DocCategory;
  blocks: DocBlock[];
};

export const DOC_ARTICLES: DocArticle[] = [
  {
    id: "sign-in",
    title: "Sign in",
    category: "Setup",
    blocks: [
      {
        type: "p",
        text: "Sign in with GitHub. Access is limited to members of the configured organization and to people on the allowlist. Each person uses their own Oxen API key.",
      },
      {
        type: "p",
        text: "On a local install with no GitHub OAuth app, Continue with this machine’s GitHub uses the account already logged in on that computer. Production sends you through GitHub’s sign-in page.",
      },
    ],
  },
  {
    id: "oxen-key",
    title: "Add your Oxen API key",
    category: "Setup",
    blocks: [
      {
        type: "p",
        text: "Open Settings from your avatar, then Providers. Paste the key from your Oxen account. It is saved encrypted on the server and is not shown again.",
      },
      {
        type: "p",
        text: "Generate stays unavailable until a key is saved. Replacing the key is the same paste. Removing it stops new generations for this account.",
      },
    ],
  },
  {
    id: "providers",
    title: "Video providers: VideoRouter",
    category: "Generate",
    blocks: [
      {
        type: "p",
        text: "Oxen runs every job by default. Video jobs can also go to VideoRouter. Save your own VideoRouter key in Settings, then Providers. It is encrypted on the server like the Oxen key and is not shown again. Each person uses their own key and balance.",
      },
      {
        type: "p",
        text: "With both keys saved, a video mode shows a Provider switch in the composer. Switching clears the model, because models belong to a provider, and puts the count back to 1×. Image, audio, and chat stay on Oxen.",
      },
      {
        type: "ul",
        items: [
          "Generate shows VideoRouter’s own quote, for example about $0.99, or about $0.99, up to about $1.55 when another host may run it. The quote is an estimate: the real charge is recorded after the job, and the job shows both when they differ, for example Quoted $0.013 · Charged $0.019.",
          "A VideoRouter job is never sent without a quote. While the price is loading Generate waits, and if VideoRouter cannot price the job, Generate says so and nothing is sent.",
          "Allow pricier fallback hosts is off by default. Off, a job runs only on the host it was priced for. On, VideoRouter may use another host and Generate also shows the likely top price.",
          "If VideoRouter takes only some of a 2× to 4× run, Studio says how many were made; only those run and are charged.",
          "A line under Generate says when VideoRouter may adjust or ignore a setting, or cannot confirm it.",
          "A count above 1× sends that many separate jobs. The price shown covers all of them.",
          "References go to VideoRouter as signed Studio links. A local install without a public address cannot send references.",
          "The model menu lists the cheapest first, with what each model takes, for example 30 img · 10 vid · 10 aud. Any VideoRouter model with reference limits takes references under its own name; there is no separate reference model to pick. A model that would skip some attached files moves down, shows muted, and says why, for example Takes no videos.",
          "A reference video is billed for its own seconds as well as the output’s, at the model’s reference rate when it has one. The menu shows that as + $0.14/s of ref video. Studio does not send the clip’s length, so VideoRouter prices it at the longest it accepts and the line under Generate says so; the charge after the job is the real one.",
          "Text → Video does not list extend or motion models, which need a clip to work from.",
          "On VideoRouter, Seedance 2.0 and 2.5 on fal and AtlasCloud offer Auto at the top of Length: the model picks how long the scene runs. VideoRouter holds the price of the longest clip (30 seconds on 2.5, 15 on 2.0) while it renders and charges only the length you get, so the quote is the most it can cost. Auto does not work with a reference video; pick a length there. Other VideoRouter models have no Auto, and a job sent without a length is 4 seconds.",
          "In Image → Video and Video → Video, Task (Auto, Extend video, Edit video) narrows the model menu to the models that can do it. Extend continues one reference video, and Length is the seconds added. Edit changes it and keeps its length and frame. On VideoRouter, Seedance 2.5 and HappyWan extend and edit; Wan 3.0 and Seedance 2.0 edit only. Either task needs exactly one reference video, mentioned in the prompt. Extend takes nothing else: no images, frames, or audio, so character faces and voices have to come from the clip itself.",
          "VideoRouter jobs cannot be cancelled. Remove from Studio still takes one out of your library.",
          "Finished videos are copied into Studio like any other result. VideoRouter keeps its own copy for 30 days.",
          "Jobs, History, and Project Spend name the provider and the host that ran a job, and show what it actually cost once VideoRouter reports it. A failed job is refunded and costs nothing.",
          "Buy Credits shows the VideoRouter balance while VideoRouter is selected.",
        ],
      },
    ],
  },
  {
    id: "first-generation",
    title: "Make an image or video",
    category: "Generate",
    blocks: [
      {
        type: "p",
        text: "No mode is selected until you choose one. Pick a mode, choose a model, and describe the shot. Generate queues the job. The canvas stays on this session. Open Library for earlier work.",
      },
      {
        type: "ul",
        items: [
          "Text → Image and Image → Image make stills.",
          "Text → Video, Image → Video, and Video → Video make clips.",
          "Text → Audio makes sound from the prompt.",
          "Chat answers a question and can look at an image or a PDF.",
        ],
      },
      {
        type: "p",
        text: "A mode the current model cannot run is ghosted. Choosing a ghosted mode clears the model so you can pick one that fits.",
      },
    ],
  },
  {
    id: "models",
    title: "Models, stars, and defaults",
    category: "Generate",
    blocks: [
      {
        type: "p",
        text: "The model menu searches the live Oxen catalog. Star a model to keep it on your Oxen account. Starred models are listed first.",
      },
      {
        type: "p",
        text: "Settings → Models can set a preferred model for each mode. Those defaults start empty and stay empty until you choose them. Changing the model resets the count to 1×.",
      },
      {
        type: "p",
        text: "The icons beside a model’s name show what it can run, in the order of the mode pills. Hover one for its name.",
      },
      {
        type: "ul",
        items: [
          "A picture is Text → Image. A picture with a pencil is Image → Image.",
          "A frame with a play mark is Text → Video. A picture with a play mark is Image → Video. A play frame with a pencil is Video → Video.",
          "Sound bars are Text → Audio. A speech bubble is Chat.",
          "In Library and in a project’s Jobs, the icon is the one mode that run used.",
        ],
      },
    ],
  },
  {
    id: "references",
    title: "References and mentions",
    category: "Generate",
    blocks: [
      {
        type: "p",
        text: "Drop images, video, or audio anywhere on the composer card. You can also use Add media, or attach from Library and from a saved gallery. To attach a screenshot or a copied image, click in the prompt and paste (⌘V). It attaches like a dropped file when the model takes images and the image is PNG, JPEG, GIF, WebP, AVIF, or BMP. Pasted text still pastes as text. Attached files sit under the prompt in sections (Images, Videos, Audio, and Documents in chat), each with a count against the model’s limit, and a kind the current model does not take stays listed, dimmed, with Not used by this model so you can remove it.",
      },
      {
        type: "p",
        text: "Type @Image1, @Video1, or @Audio1 to point at an attachment. The number stays editable, and dragging a chip updates which file that number means. @Image4 or @4 filters the mention menu. Enter or a click confirms it.",
      },
      {
        type: "p",
        text: "Reference modes, including Seedance 2.5, can run with no file attached. On Seedance, each image or video can be marked Character, Background, Object, or Style. Character sends faces and people on the face input. Background, Object, and Style are normal references, and the prompt should say what each @Image or @Video does. Seedance 2.5 also has a Task control: Auto lets the prompt decide, Edit video changes a reference clip, and Extend video continues it. Edit and Extend need a reference video and work best with MOV. Edit keeps the length on Auto. A reference video on Seedance 2.5 is sent as adaptive, because Seedance may read the prompt as an extension and then accept only that ratio. A job with no video keeps the aspect you chose.",
      },
      {
        type: "p",
        text: "Some video models take a first frame and a last frame. The video starts on one and ends on the other, exactly. On an Image → Video model that takes only frames, such as Seedance 2.5 Image to Video, the first image you add is the First frame and the second is the Last frame. Drag a chip to swap them. These models take no references, so an @slot adds its note and no image, and attaching a frame writes nothing into the prompt. On a model that takes frames and references, such as Kling 4.0 Reference to Video or Wan 3.0, every image starts as a reference, and the menu on its chip sets it to First frame or Last frame. A last frame needs a first frame. Where the chip shows Real face, tick it when the frame shows a real person, or the model may block the run. Seedance 2.5 Reference to Video has no frame inputs. Its images only guide the look.",
      },
      {
        type: "p",
        text: "Character is a tight headshot only. A full body, a pose, or the room marked Character sends the wrong face. Background is the empty place. Object is a prop, a body, a pose, or the outfit, and the prompt has to say which. Style is light and color, and it copies the people and the room in that frame unless the prompt forbids it. Audio has no role. Insert bindings adds one line per chip, using the chip numbers, and leaves a line that is already in the prompt. With two or more audio clips, name who speaks on every line. An offscreen voice has no face, so name it every time it speaks. A file keeps its number when its role changes. A new file takes the next number.",
      },
    ],
  },
  {
    id: "cost",
    title: "Count, cost, and credits",
    category: "Generate",
    blocks: [
      {
        type: "p",
        text: "Count runs from 1× to 4× and always starts at 1×. It resets to 1× when the model changes, so a previous 4× run does not carry into the next session.",
      },
      {
        type: "p",
        text: "Generate shows the estimated cost, including resolution, count, and duration. Buy Credits shows the live dollar balance and opens Oxen billing. After a job finishes, the result shows what Oxen actually billed, once Oxen reports that charge.",
      },
    ],
  },
  {
    id: "draft",
    title: "Draft mode",
    category: "Generate",
    blocks: [
      {
        type: "p",
        text: "Seedance 2.5 can preview a shot at 480p, then re-render that same shot at 1080p.",
      },
      {
        type: "ul",
        items: [
          "Check 480p draft, then generate. The preview is 480p.",
          "When it finishes, press Render 1080p on the result. That re-makes the same shot and does not ask for the prompt again.",
          "The preview stays available for 7 days. After that, Render 1080p is disabled.",
        ],
      },
    ],
  },
  {
    id: "multi-shot",
    title: "Multi-shot video",
    category: "Generate",
    blocks: [
      {
        type: "p",
        text: "Models that offer Add shot can make a video from several shots. The prompt box is shot 1.",
      },
      {
        type: "ul",
        items: [
          "Press Add shot for each following shot.",
          "Give every shot its own prompt and duration.",
          "Generate sends the shots together as one video.",
        ],
      },
    ],
  },
  {
    id: "chat",
    title: "Chat, images, and PDFs",
    category: "Generate",
    blocks: [
      {
        type: "p",
        text: "Choose Chat, pick a chat model, and send a question. Drop an image or a PDF if the model should look at it. PDFs must be 24MB or smaller.",
      },
      {
        type: "p",
        text: "The thread stays on the canvas until you press New. It is not saved in the library. Send is the same action as Generate in the other modes.",
      },
    ],
  },
  {
    id: "prompts-galleries",
    title: "Saved prompts and galleries",
    category: "Generate",
    blocks: [
      {
        type: "p",
        text: "Save prompt stores the current text. Load prompt puts a saved one back in the box. The prompt box can be resized from the handle under it.",
      },
      {
        type: "p",
        text: "A look is named prompt text about how things should feel: film stock, lens, light, color, era, motion. It is words only and never changes model settings; the Style reference role is an image. Look, under the prompt, opens your collection, grouped as Camera, Light, Color, Era, Motion, or Other, with starred looks first. Pick up to five. They show as numbered chips under the prompt, not as text in the box, and What the model receives shows them ahead of the prompt in chip order, each ending with a period. Remove a chip and the prompt stays as it is. Select prompt text and choose Save as look to turn it into a new look. Looks live on the profile, so every project can use them, and a project keeps its applied looks. Each run records which looks it used.",
      },
      {
        type: "p",
        text: "A project prompt is named prompt text kept with one project, for what most scenes share or what only some need. Each one is Every scene, on for each new job, or On request, off until you pick it. Prompts, beside Look while a project is open, lists them all with their state; type to filter, and click or press Enter to switch one on or off for this job. The project does not change. The ones that are on show as chips under the prompt, with a dashed edge so they read apart from look chips, not as text in the box. What the model receives shows them after the looks and ahead of the scene, in list order. Remove an Every scene chip and it is off for this job only; Prompts then reads how many are on, such as 2 of 3 on, and Put back turns them all on again. New job starts with the Every scene set. Mentions such as @Image1 or @Maya work inside a project prompt the same way as in the scene. The Brief lists the prompts in their two groups: drag a row to reorder, switch Every scene on or off to move it, and Add prompt to write a new one; an Every scene prompt added there is on for the job in progress too. A project keeps up to 50. With a project open, Save prompt asks whether it goes to this project or to My prompts, Save as project prompt keeps selected text, and To project in Load prompt copies a saved prompt into the project. If looks, project prompts, and the scene together pass 8,000 characters, the composer says so before you run. Each run records which project prompts were on, and Load into composer switches the same ones back on, leaving out any deleted since. A share link carries the Every scene prompts.",
      },
      {
        type: "p",
        text: "A gallery has a handle, the name with the spaces removed. You can edit it, and it has to be unique on the profile. Image, Video, and Audio stay reserved for file mentions. @Maya attaches the first items in that gallery, featured image first. Take, from 1 to 4, sets how many; it starts at 1. @Loft.wide attaches the item with that label. Studio turns those names into @Image, @Video, and @Audio numbers when it sends, keeps the prompt you wrote, and shows the expanded prompt under What the model receives.",
      },
      {
        type: "p",
        text: "A slot is a name you can use in any prompt, with or without a project open. Slots opens from the top bar and docks with Library and Projects. The list groups those rows as Images, Videos, Audio, or Notes, and a filter shows one of those. A slot with files is grouped by the kind it has the most of. Notes are slots with words and no files. Each slot is one row with a thumbnail, its name and handle, and how many files it holds. Click a row to open it; one slot is open at a time, and a slot you just added opens by itself. With seven or more slots a Find box appears above the list and narrows it by name or handle as you type. Insert on the row writes the handle at the cursor without opening the slot, and files can be dropped on a closed row. While a file is over a slot, the slot says Drop to add to it, and it says Adding while the upload runs. An audio file shows as one row with its whole name and a Play button. A slot has a handle, a take from 1 to 4, its own files (up to 12) or one whole gallery, and an optional note. Add from gallery opens a picker in the panel: choose a gallery, then tick the images you want and press Add selected, or press Use whole gallery so the slot follows that gallery as it changes. The picker shows how many of the 12 are used and stops ticking when the slot is full. Picked files keep their gallery order and role, and files already in the slot are skipped. On a slot linked to a whole gallery the button reads Use only these: the slot then holds just the picked files and is no longer linked. The card says Whole gallery with the name and count, and Unlink removes the link. A slot with a note and no files is a text slot. Back returns to the gallery list, and Esc or × returns to the slot. @Maya attaches the photos and, the first time that name appears, puts the note in parentheses. A slot with only a note, such as @Skin, is replaced by that note. A note can name other slots or galleries: write @Hair in Maya’s note and @Maya brings the hair photos and note too. Slots nest three deep, and a note that would loop back to its own slot is not saved. Everywhere is the default, so the slot works in every project and in a regular prompt. Set Where to one project and it works only while that project is open. Typing @ while that project is open lists its slots and the Everywhere slots, each with its name and its handle. Choosing one writes that handle into the prompt, and the prompt stays as written when references are removed or reordered. The project header lists that project’s slot handles and opens the same panel. To fill a slot from work you already have, tick items in the library, in an opened set, or in an open gallery, then choose Add to slot beside Gallery. The menu lists the open project’s slots and the Everywhere slots. New slot… asks for a name and makes the slot in the open project, or Everywhere when none is open. Files go after the slot’s own files in the order you picked them, or in gallery order inside a gallery. A file already in the slot is skipped. A slot holds 12 files, so Studio adds what fits and says how many did not. Items still running or failed wait until they finish. A slot that uses a gallery takes no files of its own, so it shows greyed out with that gallery’s name. The menu stays open and says how many were added.",
      },
      {
        type: "p",
        text: "A gallery can have a caption under its name, up to 500 characters, and each image can have a note, up to 280 characters, in its own field under the one-word label. A note can contain spaces. A label still cannot. Notes and captions are for people and are not sent to the model. Find a gallery matches the name, the caption, and any note. Filter images, inside a gallery, matches the caption and that image’s name, label, and note. Select images and choose Set note to write one note on all of them. Empty text clears the field.",
      },
      {
        type: "p",
        text: "A gallery keeps a named set of references. Gallery, on image edit and video modes, opens the same panel as Library → Galleries: the gallery you opened last, or the list of galleries when none is open yet. The panel docks on the left with the library, the peek, and Projects, and they share one width. The corner control docks that set on the left, on the right, or up from the bottom. Close it with ×, with Esc, with ⌘⇧G, or with a click outside the panel. Attach all adds the whole set to the composer. Drag one tile onto the prompt to add just that file. Drag a tile to another place in the gallery to change the order, and the order is saved with the gallery. New files sort themselves: images, video, and audio each land in their own group. An image or video starts as a character. Mark it Background, Object, or Style and it moves into backgrounds, objects, and styles. Library → Galleries lists every gallery before a mode is chosen. A gallery with more than four items shows its featured image larger. Edit and Delete are on each card. Inside a gallery, drop images, video, or audio, or drag library tiles into the panel to add them. That drop takes those three whether or not the current model does. Import, on the open gallery and on the gallery list, opens a file picker for those same three, several at once. Choose a gallery and the files are added after the items already there, in the order they were picked. Leave the gallery unchosen, or choose New gallery, and the pick creates a gallery and puts the files in it. A gallery holds 96 items, so Import adds what fits and says how many were added and how many did not fit. That is the same when the new gallery’s pick is larger than 96. A file that is not an image, a video, or audio is skipped, and Import says how many. A file already in the gallery stays, and the same one is not added again. A new file from the picker is a new library file. Click an image or a video to open a lightbox and move through those items with the arrows or a swipe. Each step shows the next image at once. Click an image again for actual size. Play on a video opens that same lightbox and starts the video. The clip keeps its shape, with a soft still in the leftover space. Drag or click the track to move through it. Expand wide makes that frame wider. Full screen uses the browser’s full screen, and the same control leaves it. Esc leaves full screen, then closes the view. Play on audio opens a small player. Select items, then Attach, to add that set to the current generation. Select items, then Remove from gallery to take them out of that gallery (the files stay in the library), or copy or move them into another gallery or a new one. Delete on that bar deletes the selected files themselves, and they leave every gallery that held them. In an opened set in the library, every image has a checkbox, the large one included. Tick the ones you want, then Gallery, Attach, Download, or Delete acts on all of them, and each button shows the count. Gallery opens the list, and New gallery stays at the bottom of it. With nothing ticked those buttons act on the image being shown, and Add all sends the whole set in one click. Choosing a gallery keeps the list open and says how many items were added.",
      },
      {
        type: "p",
        text: "A collection keeps the galleries about one subject together, such as a character, a client, or a shoot. It holds galleries only, and a gallery is in one collection or in none. The Galleries screen shows each collection as a section you can fold, with its cover, name, and counts, and galleries with no collection sit below under Ungrouped. New collection is at the top of the list. Drag a gallery card onto a section to file it there, or use Move to collection on the card, which also offers New collection and No collection. Filing a gallery somewhere else moves it. Open a collection from its cover or name. The Galleries tab shows its galleries as tiles you can drag into order, with Add galleries and Remove from collection; removing only takes the gallery out. All assets shows every file in those galleries once, with the same filter and selection bar as past work. Set as cover, on an image there, makes it the collection’s cover, and Reset cover in the head goes back to the automatic cover, the featured image of the first gallery that has one. Deleting a collection keeps its galleries and files.",
      },
    ],
  },
  {
    id: "projects",
    title: "Projects, references, and jobs",
    category: "Generate",
    blocks: [
      {
        type: "p",
        text: "A project keeps a brief, numbered references, and the jobs run from it. Projects opens from the top bar and docks with the other panels. Open a project and a header sits above the composer with its name, how many references are attached, and the last run. References, Jobs, Spend, and Brief open the matching tab.",
      },
      {
        type: "p",
        text: "References are the project’s galleries and files, numbered in the order they arrived. Tick what is active, give each image a role, and the composer attaches that set up to the budget and the model’s own limits. Drag a card, or use the arrows, to change their order. Hover an image for a larger thumbnail, or audio and video for a small player. Remove one, or change their order, and the chip numbers update. The prompt stays as you wrote it.",
      },
      {
        type: "p",
        text: "The Brief’s Model picker lists the models from the Oxen catalog that take image, video, or audio references, with each model’s limits beside it. Pick one and it becomes the project model: New job and opening the project use it, and runs do not change it. Leave it unset and the last run’s model and settings come back instead. The composer’s own picker can still use another model for a single run without rewriting the project.",
      },
      {
        type: "p",
        text: "New job, in the project header, the Projects panel, the Jobs tab, and the Brief, starts a fresh run from the brief: its prompt, its looks, the active references, the project model and its saved settings, with the count back to 1×. Edits in the composer are kept as the project’s draft and come back the next time the project opens. The header badge says whether the composer is showing that draft or a new job.",
      },
      {
        type: "p",
        text: "Jobs lists each run from the project, newest first, with when it ran, its status, model, and cost; a failed run shows its error on the row. Click a job to open it, one at a time. The top row has Re-run, Load into composer, and Add outputs to references, then when it ran, how long it took, and how many outputs it made. Prompt is what you wrote and Sent to the model is what went out with the looks; both start closed, open on click, and have Copy. A multi-shot run lists each shot and its length. References are grouped Images, Videos, and Audio with their number, role, and file name: click one to see it full size or play it, and Attach (or Attach all) adds it to the project’s references for the next run. A file that is gone from Studio says Gone, and a kind the current model takes none of is skipped with a note. Each finished output can be opened in the canvas, downloaded, or attached the same way.",
      },
    ],
  },
  {
    id: "project-spend",
    title: "Project spend",
    category: "Generate",
    blocks: [
      {
        type: "p",
        text: "Spend, next to Jobs in an open project, adds up what the project’s runs cost: a total, then Images, Video, and Audio with their amount and how many jobs. A batch of 4 counts once, at the estimate for the whole batch. Range picks All time, Last 30 days, or Last 7 days. Below, When lists the spend newest first By day, By week (weeks start Monday), or By month, with a small bar per row. Days follow your device’s time zone.",
      },
      {
        type: "p",
        text: "Until a provider reports the real charge, the figures are Studio’s estimates at the time of each run, the cost the generate button showed. Failed and cancelled runs are one separate line and stay out of the totals; a batch where some outputs finished counts in full. Runs from before Studio recorded costs show as jobs with no cost recorded, along with the date costs start.",
      },
      {
        type: "p",
        text: "A provider that reports what it charged, such as Oxen or VideoRouter, replaces the estimate with that real charge once every output of the job has reported it, and the note under the totals says how many jobs that covers. When a project has runs on more than one provider, a line splits the total by provider.",
      },
      {
        type: "p",
        text: "Media made outside a project, or in the wrong one, can be moved. Tick it in the Library, or open a set, and choose Add to project. The menu lists this profile’s projects with the current one marked, plus Remove from project. A whole run moves together, because its cost counts once: picking one output of 4 moves all 4, and the menu says so. Moving media takes its cost out of the old project’s spend and into the new one, and the run shows in that project’s Jobs. The project’s brief, references, and galleries stay as they were, and Remove from project keeps the media in the Library.",
      },
    ],
  },
  {
    id: "library",
    title: "Library and history",
    category: "Library",
    blocks: [
      {
        type: "p",
        text: "Library is past work, using small thumbnails, on its own page right of the rail and grouped by day: Today, Yesterday, then the date. Filter by tag, by All, Images, Videos, or Audio, and by the provider and model already in this library. An empty provider or model means all of them. Tags apply to a generation group, not each variation. Galleries, Projects, and Slots dock on the left and share one width. The corner control moves that set to the right or up from the bottom. Settings slides in from the right and stays there. Tick tiles to Download, Attach, Gallery, Add to project, Add to slot, or Delete them together. Gallery opens the list, and New gallery stays at the bottom of it. Once something is attached, Back to Create in the Library header returns to the composer as it was. On a phone the Library fills the screen above the tab bar, and Galleries opens from its header. Settings stays on the profile icon.",
      },
      {
        type: "p",
        text: "Settings → Library sets how many groups load at a time: 12, 24, 36, 48, or 96. The default is 36. A gallery card shows that same number of items. A group of variations counts as one item. Older work loads as you scroll toward the end of the Library, and That’s everything marks the end. Select loaded ticks every tile loaded so far, and Download loaded saves them while older work is still to load.",
      },
      {
        type: "p",
        text: "Click a library image to see it in the detail panel beside the grid: its prompt, model, cost, and tags, with Attach, Download, and Delete. On a phone a tap opens it full screen, and Esc or X closes it. Click the image, or a variation thumb, to open it full size. Esc closes the Library and returns to Create.",
      },
      {
        type: "p",
        text: "Profiles share this account and Oxen key. Open the account menu from the profile icon to switch profiles. The current name is listed there. Edit, beside each name, changes the name in place. Library and galleries follow the active profile. Saved prompts stay on the account. Deleting a profile moves its media to another profile.",
      },
    ],
  },
  {
    id: "delete",
    title: "Delete from Studio and Oxen",
    category: "Library",
    blocks: [
      {
        type: "p",
        text: "There is one Delete control: on a library tile, on the bar of an opened set, on the selection bar, on an open gallery’s selection bar, and on the canvas. It opens a menu with two choices and says how many items it covers. Remove from Studio takes the items out of Studio and leaves the Oxen copies. Delete everywhere also removes the files from your Oxen repo. Nothing is deleted until you pick one, and Esc closes the menu. Afterwards Studio says what happened: how many were removed, how many had no Oxen copy left, and how many Oxen could not remove. A file removed from Oxen leaves the repo’s branch, but Oxen storage stays the same, because the repo history keeps it.",
      },
      {
        type: "p",
        text: "History → Clear failed removes failed and cancelled jobs, and succeeded jobs that never saved a file. Jobs still running stay. Settings → Cleanup can do that same cleanup, rebuild missing thumbnails, or wipe this account’s Studio media. Also delete from Oxen removes the matching files from your Oxen repo. Cancelling a job in the Oxen queue does not remove a file that already succeeded.",
      },
    ],
  },
  {
    id: "shortcuts",
    title: "Keyboard shortcuts",
    category: "Shortcuts",
    blocks: [
      {
        type: "ul",
        items: [
          "⌘↵ generates or sends. On Windows and Linux that chord is Ctrl+Enter.",
          "⌘⇧L opens and closes the library.",
          "⌘⇧G opens and closes the gallery. It opens the Galleries screen with its collections and comes back to what was open last: a gallery, a collection, or the list. It stays with a text field, and with a menu that already uses that key.",
          "⌘⇧, opens Settings. ⌘, is left for the browser.",
          "? opens this help, unless the cursor is in a text field.",
          "Esc closes help, Settings, Projects, Slots, the library, a peek, or a full-size image.",
          "In the full-size view, the left and right arrow keys move between variations.",
          "While the @ mention menu is open, the arrow keys move through matches and Enter inserts one.",
        ],
      },
    ],
  },
  {
    id: "settings",
    title: "Settings",
    category: "Settings",
    blocks: [
      {
        type: "p",
        text: "Settings is in the top bar and under your avatar. It slides in from the right. The panes are API key, API tokens, Models, Library, Notifications, and Cleanup.",
      },
      {
        type: "ul",
        items: [
          "Notifications can alert you in the open app when a job finishes, and can offer to install the studio on this device.",
          "Branding, for admins, sets the site name and logo. A blank name uses Oxen Studio and the bundled mark.",
          "Allowlist, for admins, adds GitHub accounts. A row binds to that account’s id the first time they sign in.",
        ],
      },
      {
        type: "p",
        text: "API tokens let a script or an agent use the Studio API as you. Give a token a name and a daily cap in dollars, from $0.50 to $500; the day resets at midnight UTC. The token is shown once, so copy it then. It can generate, read your library, and organise galleries, slots, and collections, but it cannot change settings or delete anything. Revoke stops it at once.",
      },
    ],
  },
];

function articleText(article: DocArticle): string {
  const parts = [article.title, article.category];
  for (const block of article.blocks) {
    if (block.type === "p") parts.push(block.text);
    else parts.push(...block.items);
  }
  return parts.join("\n").toLowerCase();
}

export function filterDocs(
  articles: readonly DocArticle[],
  query: string,
  category: DocCategory | "All",
): DocArticle[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return articles.filter((article) => {
    if (category !== "All" && article.category !== category) return false;
    if (words.length === 0) return true;
    const haystack = articleText(article);
    return words.every((word) => haystack.includes(word));
  });
}
