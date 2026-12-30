#include <Arduino.h>
static uint16_t crc16(const uint8_t *bytes, int n) {
  uint16_t crc=0xffff;
  while(n--){crc^=*bytes++; for(int bit=0;bit<8;bit++)crc=(crc>>1)^((crc&1)?0xa001:0);}
  return crc;
}
void setup(){Serial.begin(115200); Serial2.begin(19200,SERIAL_8E1,16,17);pinMode(4,OUTPUT);digitalWrite(4,LOW);}
void loop(){
  static bool commanded=false;
  uint8_t packet[8]={1,(uint8_t)(commanded?3:6),0,0,0,1,0,0};
  uint16_t crc=crc16(packet,6);packet[6]=crc;packet[7]=crc>>8;
  while(Serial2.available())Serial2.read();
  digitalWrite(4,HIGH);Serial2.write(packet,8);Serial2.flush();delay(6);digitalWrite(4,LOW);
  uint8_t reply[8];int used=0;unsigned long start=millis();
  while(millis()-start<40 && used<(commanded?7:8)){if(Serial2.available())reply[used++]=Serial2.read();else delay(1);}
  if(used==(commanded?7:8) && crc16(reply,used)==0 && reply[0]==1 && reply[1]==packet[1]){
    if(commanded)Serial.printf("Fin de course = %u\n",reply[4]);
    else {commanded=true;Serial.println("Consigne acquittee");}
  }else Serial.println("Expiration Modbus");
  delay(24);
}
