$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
python -X utf8 "$scriptDir\update.py"
