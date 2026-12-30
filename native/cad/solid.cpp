// Open CASCADE worker. Inputs are validated millimetre sketches from the Rust host.
#define _USE_MATH_DEFINES
#include <BRepAlgoAPI_Cut.hxx>
#include <BRepAlgoAPI_Fuse.hxx>
#include <BRepBuilderAPI_MakeEdge.hxx>
#include <BRepBuilderAPI_MakeFace.hxx>
#include <BRepBuilderAPI_MakePolygon.hxx>
#include <BRepBuilderAPI_MakeWire.hxx>
#include <BRepCheck_Analyzer.hxx>
#include <BRepMesh_IncrementalMesh.hxx>
#include <BRepPrimAPI_MakePrism.hxx>
#include <BRep_Tool.hxx>
#include <TopoDS.hxx>
#include <TopExp_Explorer.hxx>
#include <gp_Circ.hxx>
#include <fstream>
#include <iostream>
#include <stdexcept>
#include <cstdio>
#include <memory>
#include <sstream>
#include <STEPControl_Reader.hxx>
#include <STEPControl_Writer.hxx>
#ifndef _WIN32
#include <sys/resource.h>
#endif

using File = std::unique_ptr<std::FILE, decltype(&std::fclose)>;
static TopoDS_Shape readPrism(std::FILE* in) {
    double z, depth, x, y, radius;
    unsigned count;
    if (std::fscanf(in,"%lf %lf %lf %lf %lf %u",&z,&depth,&x,&y,&radius,&count)!=6) throw std::runtime_error("Paramètres d’extrusion illisibles");
    TopoDS_Wire wire;
    if (radius > 0) {
        gp_Circ circle(gp_Ax2(gp_Pnt(x,y,z), gp_Dir(0,0,1)),radius);
        wire = BRepBuilderAPI_MakeWire(BRepBuilderAPI_MakeEdge(circle));
    } else {
        if (count < 3 || count > 256) throw std::runtime_error("Contour invalide");
        BRepBuilderAPI_MakePolygon polygon;
        for (unsigned i=0; i<count; ++i) {
            if (std::fscanf(in,"%lf %lf",&x,&y)!=2) throw std::runtime_error("Point du contour illisible");
            polygon.Add(gp_Pnt(x,y,z));
        }
        polygon.Close();
        wire = polygon.Wire();
    }
    const auto face=BRepBuilderAPI_MakeFace(wire).Face();
    if (!BRepCheck_Analyzer(face).IsValid()) throw std::runtime_error("Contour ouvert ou croisé");
    return BRepPrimAPI_MakePrism(face,gp_Vec(0,0,depth)).Shape();
}
int main(int argc, char** argv) {
#ifndef _WIN32
    struct rlimit memory={1024UL<<20,1024UL<<20}; setrlimit(RLIMIT_AS,&memory);
#endif
    try {
        File in(std::fopen("sketch.txt","rb"), &std::fclose);
        unsigned count;
        if (!in || std::fscanf(in.get(),"%u",&count)!=1 || count>128) throw std::runtime_error("Esquisse absente ou invalide");
        TopoDS_Shape body;
        File source(std::fopen("source.step","rb"), &std::fclose);
        if (source) {
            std::string bytes; char chunk[8192];
            while (size_t n=std::fread(chunk,1,sizeof(chunk),source.get())) {
                if (bytes.size()+n>2000000) throw std::runtime_error("Pièce STEP trop volumineuse");
                bytes.append(chunk,n);
            }
            if (std::ferror(source.get())) throw std::runtime_error("Lecture du STEP interrompue");
            std::istringstream step(bytes);
            STEPControl_Reader reader;
            if (reader.ReadStream("source.step",step)!=IFSelect_RetDone || reader.TransferRoots()==0)
                throw std::runtime_error("Aucun solide STEP lisible");
            body=reader.OneShape();
            if (!TopExp_Explorer(body,TopAbs_SOLID).More())
                throw std::runtime_error("Le fichier STEP doit contenir un solide");
        }

        for(unsigned i=0;i<count;++i){
            char token[8];
            if (std::fscanf(in.get(),"%7s",token)!=1) throw std::runtime_error("Opération absente");
            std::string op(token);
            auto tool=readPrism(in.get());
            if (body.IsNull() && op=="add") body=tool;
            else if (op=="add") body=BRepAlgoAPI_Fuse(body,tool).Shape();
            else if (op=="cut") body=BRepAlgoAPI_Cut(body,tool).Shape();
            else return 2;
        }
        if (body.IsNull() || !BRepCheck_Analyzer(body).IsValid()) throw std::runtime_error("Solide invalide");
        if (argc==2 && std::string(argv[1])=="--step") {
            STEPControl_Writer writer;
            if (writer.Transfer(body,STEPControl_AsIs)!=IFSelect_RetDone || writer.Write("output.step")!=IFSelect_RetDone)
                throw std::runtime_error("Écriture du solide STEP impossible");
            return 0;
        }
        BRepMesh_IncrementalMesh mesher(body,0.05,false,0.15,false);
        File out(std::fopen("mesh.bin","wb"), &std::fclose);
        if (!out) throw std::runtime_error("Impossible de créer le maillage");
        unsigned triangles=0;
        for (TopExp_Explorer it(body,TopAbs_FACE); it.More();it.Next()) {
            auto face=TopoDS::Face(it.Current()); TopLoc_Location loc;
            auto tri=BRep_Tool::Triangulation(face,loc);
            if (tri.IsNull()) continue;
            for (int i=1;i<=tri->NbTriangles();++i) {
                if (++triangles>50000) throw std::runtime_error("Maillage trop détaillé");
                int a,b,c; tri->Triangle(i).Get(a,b,c);
                if(face.Orientation()==TopAbs_REVERSED) std::swap(b,c);
                for(int n:{a,b,c}) { auto p=tri->Node(n).Transformed(loc.Transformation());
                    float values[]={float(p.X()),float(p.Y()),float(p.Z())}; if (std::fwrite(values,sizeof(values),1,out.get())!=1) throw std::runtime_error("Écriture du maillage interrompue"); }
            }
        }
        return std::fclose(out.release())==0 && triangles ? 0 : 1;
    } catch (const Standard_Failure& e) { std::cerr << e.GetMessageString(); }
      catch (const std::exception& e) { std::cerr << e.what(); }
    return 1;
}
