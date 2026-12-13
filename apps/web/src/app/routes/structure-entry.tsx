import { mount } from "@web/app/main.js";
import { LearnPage } from "@web/app/routes/learn-page.js";

document.title = "MonoAtlas · Learn";
mount("learn", <LearnPage />);
