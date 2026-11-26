// Someone this browser remembers goes straight to the web app (runs before the landing page paints).
try { if (localStorage.getItem('vsp.web.session')) location.replace('/app/') } catch (e) { /* storage blocked */ }
