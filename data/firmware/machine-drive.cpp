#include <Arduino.h>
static uint16_t crc16(const uint8_t *bytes,int n){
  uint16_t crc=0xffff;while(n--){crc^=*bytes++;for(int bit=0;bit<8;bit++)crc=(crc>>1)^((crc&1)?0xa001:0);}return crc;
}
static bool active=false;
void setup(){Serial.begin(115200);Serial2.begin(19200,SERIAL_8E1,16,17);pinMode(4,OUTPUT);pinMode(23,OUTPUT);pinMode(34,INPUT);digitalWrite(4,LOW);}
void loop(){
  static uint8_t frame[8];static unsigned count=0;static uint32_t last=0;
  if(millis()-last>12)count=0;
  bool limit=digitalRead(34);
  if(limit)active=false;
  digitalWrite(23,active?HIGH:LOW);
  while(Serial2.available()&&count<8){frame[count++]=Serial2.read();last=millis();}
  if(count==8){
    count=0;
    if(frame[0]==1 && crc16(frame,8)==0 && frame[2]==0 && frame[3]==0 && (frame[1]==3||frame[1]==6)){
      int n=6;
      if(frame[1]==6){active=frame[5]!=0&&!limit;Serial.println("Consigne moteur");}
      else {frame[2]=2;frame[3]=0;frame[4]=limit;n=5;}
      const uint16_t crc=crc16(frame,n);frame[n]=crc;frame[n+1]=crc>>8;
      delay(8);digitalWrite(4,HIGH);Serial2.write(frame,n+2);Serial2.flush();delay(6);digitalWrite(4,LOW);
    }
  }delay(1);
}
