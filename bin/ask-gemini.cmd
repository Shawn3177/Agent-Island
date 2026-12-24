@echo off
rem Runs core\askGemini.mjs with the island program, so Node.js is not needed. See skills\ask-gemini\SKILL.md
"%~dp0..\..\..\Agent Island.exe" "%~dp0..\core\askGemini.mjs" %*
