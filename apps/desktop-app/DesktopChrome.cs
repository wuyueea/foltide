using System.Drawing.Drawing2D;

static class DesktopChrome
{
    /*
ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

---

The following Lucide icons are derived from the Feather project:

airplay, alert-circle, alert-octagon, alert-triangle, aperture, arrow-down-circle, arrow-down-left, arrow-down-right, arrow-down, arrow-left-circle, arrow-left, arrow-right-circle, arrow-right, arrow-up-circle, arrow-up-left, arrow-up-right, arrow-up, at-sign, calendar, cast, check, chevron-down, chevron-left, chevron-right, chevron-up, chevrons-down, chevrons-left, chevrons-right, chevrons-up, circle, clipboard, clock, code, columns, command, compass, corner-down-left, corner-down-right, corner-left-down, corner-left-up, corner-right-down, corner-right-up, corner-up-left, corner-up-right, crosshair, database, divide-circle, divide-square, dollar-sign, download, external-link, feather, frown, hash, headphones, help-circle, info, italic, key, layout, life-buoy, link-2, link, loader, lock, log-in, log-out, maximize, meh, minimize, minimize-2, minus-circle, minus-square, minus, monitor, moon, more-horizontal, more-vertical, move, music, navigation-2, navigation, octagon, pause-circle, percent, plus-circle, plus-square, plus, power, radio, rss, search, server, share, shopping-bag, sidebar, smartphone, smile, square, table-2, tablet, target, terminal, trash-2, trash, triangle, tv, type, upload, x-circle, x-octagon, x-square, x, zoom-in, zoom-out

The MIT License (MIT) (for the icons listed above)

Copyright (c) 2013-present Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
    */
    // lucide-react 1.91.0, 24×24. Generated from the same named nodes as the
    // collection catalog and popup. SVG arcs use cubic segments of at most 90°.
    internal static bool DrawLucide(Graphics g,Pen pen,string icon)
    {
        using var path=new GraphicsPath();
        PointF current=default;
        void M(float x,float y) { path.StartFigure(); current=new(x,y); }
        void L(float x,float y) => path.AddLine(current,current=new PointF(x,y));
        void C(float ax,float ay,float bx,float by,float x,float y) =>
            path.AddBezier(current,new PointF(ax,ay),new PointF(bx,by),current=new PointF(x,y));
        void Z() => path.CloseFigure();
        void E(float x,float y,float w,float h) => path.AddEllipse(x,y,w,h);

        switch (icon)
        {
            case "BookmarkPlus": M(12,7); L(12,13); M(15,10); L(9,10); M(17,3); C(18.1f,3,19,3.9f,19,5); L(19,20);
                C(19,20.36f,18.81f,20.69f,18.5f,20.86f); C(18.19f,21.04f,17.81f,21.04f,17.5f,20.87f); L(12.99f,18.29f);
                C(12.38f,17.94f,11.62f,17.94f,11.01f,18.29f); L(6.5f,20.87f); C(6.19f,21.04f,5.81f,21.04f,5.5f,20.86f);
                C(5.19f,20.69f,5,20.36f,5,20); L(5,5); C(5,3.9f,5.9f,3,7,3); Z(); break;
            case "Folder": M(20,20); C(21.1f,20,22,19.1f,22,18); L(22,8); C(22,6.9f,21.1f,6,20,6); L(12.1f,6);
                C(11.42f,6.01f,10.78f,5.67f,10.41f,5.1f); L(9.6f,3.9f); C(9.23f,3.34f,8.6f,3,7.93f,3); L(4,3);
                C(2.9f,3,2,3.9f,2,5); L(2,18); C(2,19.1f,2.9f,20,4,20); Z(); break;
            case "House": M(15,21); L(15,13); C(15,12.45f,14.55f,12,14,12); L(10,12); C(9.45f,12,9,12.45f,9,13); L(9,21);
                M(3,10); C(3,9.41f,3.26f,8.85f,3.71f,8.47f); L(10.71f,2.47f); C(11.45f,1.84f,12.55f,1.84f,13.29f,2.47f);
                L(20.29f,8.47f); C(20.74f,8.85f,21,9.41f,21,10); L(21,19); C(21,20.1f,20.1f,21,19,21); L(5,21);
                C(3.9f,21,3,20.1f,3,19); Z(); break;
            case "Layers": M(12.83f,2.18f); C(12.3f,1.94f,11.7f,1.94f,11.17f,2.18f); L(2.6f,6.08f); C(2.24f,6.24f,2,6.6f,2,7);
                C(2,7.39f,2.24f,7.75f,2.6f,7.91f); L(11.18f,11.82f); C(11.71f,12.06f,12.31f,12.06f,12.84f,11.82f);
                L(21.42f,7.92f); C(21.78f,7.76f,22.02f,7.4f,22.02f,7.01f); C(22.02f,6.61f,21.78f,6.25f,21.42f,6.09f); Z();
                M(2,12); C(2,12.39f,2.23f,12.75f,2.58f,12.91f); L(11.18f,16.82f); C(11.7f,17.06f,12.31f,17.06f,12.83f,16.82f);
                L(21.41f,12.92f); C(21.77f,12.76f,22,12.4f,22,12); M(2,17); C(2,17.39f,2.23f,17.75f,2.58f,17.91f);
                L(11.18f,21.82f); C(11.7f,22.06f,12.31f,22.06f,12.83f,21.82f); L(21.41f,17.92f);
                C(21.77f,17.76f,22,17.4f,22,17); break;
            case "Power": M(12,2); L(12,12); M(18.4f,6.6f); C(21.91f,10.11f,21.91f,15.8f,18.41f,19.31f);
                C(14.91f,22.83f,9.22f,22.85f,5.7f,19.35f); C(2.17f,15.86f,2.14f,10.17f,5.63f,6.64f); break;
            case "Settings": M(9.67f,4.14f); C(9.79f,2.93f,10.79f,2.02f,12,2.02f); C(13.21f,2.02f,14.22f,2.93f,14.33f,4.14f);
                C(14.4f,4.9f,14.83f,5.58f,15.49f,5.96f); C(16.15f,6.34f,16.96f,6.37f,17.65f,6.05f);
                C(18.75f,5.55f,20.04f,5.97f,20.64f,7.01f); C(21.24f,8.05f,20.96f,9.38f,19.98f,10.08f);
                C(19.35f,10.52f,18.98f,11.24f,18.98f,12); C(18.98f,12.76f,19.35f,13.48f,19.98f,13.92f);
                C(20.96f,14.62f,21.24f,15.95f,20.64f,16.99f); C(20.04f,18.03f,18.75f,18.45f,17.65f,17.95f);
                C(16.96f,17.63f,16.15f,17.66f,15.49f,18.04f); C(14.83f,18.42f,14.4f,19.1f,14.33f,19.86f);
                C(14.22f,21.06f,13.21f,21.98f,12,21.98f); C(10.79f,21.98f,9.79f,21.06f,9.67f,19.86f);
                C(9.6f,19.1f,9.17f,18.42f,8.51f,18.04f); C(7.85f,17.66f,7.04f,17.63f,6.35f,17.95f);
                C(5.25f,18.45f,3.96f,18.03f,3.36f,16.99f); C(2.76f,15.95f,3.04f,14.62f,4.02f,13.92f);
                C(4.65f,13.48f,5.02f,12.76f,5.02f,12); C(5.02f,11.24f,4.65f,10.52f,4.02f,10.08f);
                C(3.04f,9.38f,2.76f,8.05f,3.36f,7.01f); C(3.96f,5.97f,5.25f,5.56f,6.35f,6.05f);
                C(7.04f,6.37f,7.85f,6.34f,8.51f,5.96f); C(9.17f,5.58f,9.6f,4.9f,9.67f,4.14f); E(9,9,6,6); break;
            case "X": M(18,6); L(6,18); M(6,6); L(18,18); break;
            default: return false;
        }
        g.DrawPath(pen,path);
        return true;
    }
}
