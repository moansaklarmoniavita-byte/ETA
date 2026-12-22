@echo off
echo Building ETA Local Signing Agent (.exe)...
python -m pip install -r requirements.txt
python -m PyInstaller --noconfirm --onefile --windowed --name "ETA-Signing-Agent" eta_agent.py
echo Done! Output: dist\ETA-Signing-Agent.exe
pause
