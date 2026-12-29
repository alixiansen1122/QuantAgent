
"use strict";
(()=>{
    const root=document.documentElement;
    function get(k){try{return localStorage.getItem("qa:"+k)}catch{return null}}
    function save(k,v){try{localStorage.setItem("qa:"+k,v)}catch{}}
    root.dataset.theme=get("theme")==="dark"?"dark":"light";
    const paths={
        home:"M3 3h7v9H3zM14 3h7v5h-7zM3 16h7v5H3zM14 12h7v9h-7z",
        terminal:"M5 5v3m0 8v4m-2-12h4v8H3zM12 2v3m0 9v4M10 5h4v9h-4zM19 7v4m0 7v4m-2-11h4v7h-4z",
        radar:"M20.5 9a9 9 0 1 1-6-5.6M17 12a5 5 0 1 1-5-5m0 5 8-8m-7 8a1 1 0 1 1-2 0 1 1 0 1 1 2 0Z",
        market:"M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H9l-5 4v-4H3V5a1 1 0 0 1 1-1Zm3 9 4-4 3 2 3-4",
        flow:"M4 4h6v6H4zM14 14h6v6h-6zM8 14v3h3M14 7h3v3",
        lab:"M3 4v16h18M6 14l5-6 4 3 6-7m-5 0h5v5",
        quantlab:"M8 3h8m-6 0v7l-6 9q-1 2 2 2h12q3 0 2-2l-6-9V3M8 14h8",
        risk:"M12 2 4 5v6q0 7 8 11 8-4 8-11V5ZM9 12l2 2 4-5",
        paper:"M20 8V5H5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h15V8H5a2 2 0 0 1-2-2m18 6h-5v4h5z",
        margin:"M3 7h18l-4-4M21 17H3l4 4M6 11v2m6-2v2m6-2v2",
        arena:"M7 3h10v7a5 5 0 0 1-10 0ZM7 5H3q0 8 5 7m9-7h4q0 8-5 7m-4 3v5m-4 1h8",
        account:"M5 3h10l4 4v14H5zM14 3v5h5M9 12h6m-6 4h4",
        tools:"M4 6h8m4 0h4M4 12h2m4 0h10M4 18h10m4 0h2M12 4h4v4h-4zM6 10h4v4H6zM14 16h4v4h-4z",
        showcase:"M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM10 8l6 4-6 4z",
        collapse:"M3 4h18v16H3zM9 4v16m7-11-3 3 3 3", menu:"M3 5h18M3 12h18M3 19h18",
        moon:"M20.8 14.3A9 9 0 0 1 9.7 3.2 9 9 0 1 0 20.8 14.3Z",
        sun:"M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5",
        write:"M4 16 16 4l4 4L8 20H4zm10-10 4 4M12 20h8"
    };
    window.frameIcon=key=>`<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="${paths[key]}"/></svg>`;
    document.addEventListener("DOMContentLoaded",()=>{
        const by=id=>document.getElementById(id);
        const rail=by("sideRail"),menu=by("wsMenu"),shade=by("railShade"),theme=by("themeToggle");
        const narrow=matchMedia("(max-width:1020px)"),medium=matchMedia("(max-width:1279px)");
        const nav=[...by("sideNav").querySelectorAll("button")];
        nav.forEach(b=>{
            b.title=b.textContent;
            b.setAttribute("aria-label",b.title);
            const label=document.createElement("span");
            label.textContent=b.title;
            b.innerHTML=frameIcon(b.id.replace(/Nav$/,""));
            b.append(label);
        });
        function toggleTheme(){
            const dark=root.dataset.theme==="dark";
            theme.innerHTML=frameIcon(dark?"sun":"moon");
            theme.title=dark?"切换浅色":"切换深色";
            theme.setAttribute("aria-label",theme.title);
            root.style.colorScheme=dark?"dark":"light";
        }
        theme.onclick=()=>{
            root.dataset.theme=root.dataset.theme==="dark"?"light":"dark";
            save("theme",root.dataset.theme);
            toggleTheme();window.dispatchEvent(new Event("resize"));
        };
        toggleTheme();
        function drawer(open){
            const shown=narrow.matches&&open;
            root.classList.toggle("navOpen",shown);
            rail.inert=narrow.matches&&!shown;
            shade.hidden=!shown;
            menu.setAttribute("aria-expanded",String(narrow.matches?shown:!root.classList.contains("navMini")));
            document.querySelector("main.shell").inert=shown;
            by("workBar").inert=shown;
            if(shown)(rail.querySelector("button.active")||nav[0]).focus();
        }
        function fit(){
            root.classList.toggle("navMini",!narrow.matches&&(medium.matches||get("nav")==="mini"));
            menu.innerHTML=frameIcon(narrow.matches?"menu":"collapse");
            drawer(false);
        }
        menu.onclick=()=>{
            if(narrow.matches){drawer(true);return}
            const mini=root.classList.toggle("navMini");
            save("nav",mini?"mini":"wide");
            menu.setAttribute("aria-expanded",String(!mini));
            window.dispatchEvent(new Event("resize"));
        };
        for(const id of ["settings","connect"]){
            const target=by(id),item=document.createElement("button");
            item.className="smallScreenTool";item.id="menu"+id;
            item.innerHTML=target.innerHTML;item.onclick=()=>{drawer(false);target.click()};
            by("sideNav").append(item);
        }
        by("mobileBrand").onclick=e=>{e.preventDefault();by("homeNav").click()};
        rail.addEventListener("click",e=>{
            if(!e.target.closest("button,a"))return;
            if(narrow.matches)drawer(false);
            if(e.target.closest("#sideNav button,.brand"))window.scrollTo(0,0);
        });
        function dismiss(){drawer(false);menu.focus()}
        shade.onclick=dismiss;
        document.addEventListener("keydown",e=>{
            if(e.key==="Escape"&&!shade.hidden&&!document.querySelector("dialog[open]"))dismiss();
        });
        narrow.addEventListener("change",fit);medium.addEventListener("change",fit);fit();
    });
})();
