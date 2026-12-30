// Move the opaque block across the laser in Scene. A PIR detects a moving person.
void setup() { Serial.begin(115200); pinMode(32,INPUT); pinMode(27,INPUT); lcdInit(); }
void loop() {
  const bool broken=digitalRead(32), motion=digitalRead(27);
  lcdLine(0,broken?"LASER OBSTRUE":"LASER RECU");
  lcdLine(1,motion?"MOUVEMENT DETECTE":"ZONE CALME");
  Serial.printf("BEAM=%d PIR=%d\n",broken,motion); delay(150);
}
