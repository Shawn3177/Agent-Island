@echo off
rem Runs core\askGemini.mjs with the island program as Node, so Node.js is not needed. See skills\ask-gemini\SKILL.md
setlocal
set "ELECTRON_RUN_AS_NODE=1"
"%~dp0..\..\..\Agent Island.exe" "%~dp0..\core\askGemini.mjs" %*
