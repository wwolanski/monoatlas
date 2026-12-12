import { mount } from "@explorer/app/main.js";
import { LearnPage } from "@explorer/app/routes/learn-page.js";

document.title = "MonoAtlas · Learn";
mount("learn", <LearnPage />);
